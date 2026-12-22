import test from "node:test";
import assert from "node:assert/strict";
import { createReaderGate, retrySeconds } from "../lib/omr-reader-gate";

function setup(t: import("node:test").TestContext, probe = async ():Promise<{awake:boolean;status?:number}> => ({awake:true})) {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const delays:number[] = [], states:string[] = [];
  const gate = createReaderGate(probe, state => states.push(state.phase), controller.signal,
    async seconds => { delays.push(seconds); });
  return {gate, delays, states, controller};
}
const limited = (after="0") => new Response(null, {status:429,headers:{"x-omr-retry":"read","retry-after":after}});

test("warmup and concurrent upload share one health probe; no early upload",async t=>{
  let probes=0, writes=0;
  let release=()=>{};
  const {gate}=setup(t,async()=>{probes++;await new Promise<void>(r=>{release=r});return {awake:true}});
  const first=gate.ready();
  const second=gate.submit(async()=>{writes++;return new Response()});
  assert.equal(writes,0); assert.equal(probes,1);
  release();await Promise.all([first,second]);
  assert.equal(writes,1);assert.equal(probes,1);
});
test("health 429 then wakeup completes before first submission",async t=>{
  let probes=0;
  const {gate,delays}=setup(t,async()=>++probes===1?{awake:false,status:429}:{awake:true});
  await gate.submit(async()=>{assert.equal(probes,2);return new Response()});
  assert.deepEqual(delays,[15]);
});
test("read rejection honors Retry-After and rechecks readiness",async t=>{
  let probes=0,writes=0;
  const {gate,delays,states}=setup(t,async()=>{probes++;return {awake:true}});
  await gate.submit(async()=>++writes===1?limited("40"):new Response());
  assert.deepEqual(delays,[40]);assert.equal(probes,2);assert.equal(writes,2);
  assert.deepEqual(states,["checking","ready","waiting","checking","ready","ready"]);
  assert.equal(retrySeconds("Sat, 01 Jan 2028 00:00:00 GMT",Date.UTC(2027,11,31,23,59,8)),52);
});
test("three retries maximum on repeated read 429",async t=>{
  let writes=0;
  const {gate,delays}=setup(t);
  await assert.rejects(gate.submit(async()=>{writes++;return limited()}),/429/);
  assert.deepEqual(delays,[15,30,60]);assert.equal(writes,4);
});
test("no submission on failed health checks",async t=>{
  let writes=0;
  const {gate,delays}=setup(t,async()=>({awake:false}));
  await assert.rejects(gate.submit(async()=>{writes++;return new Response()}));
  assert.deepEqual(delays,[15,30,60]);assert.equal(writes,0);
});
test("no replay for ambiguous delivery, app errors or unrelated 429",async t=>{
  const {gate,delays}=setup(t);
  for(const status of [400,403,413,429,500,503]) {
    const result=await gate.submit(async()=>new Response(null,{status}));
    assert.equal(result.status,status);
  }
  await assert.rejects(gate.submit(async()=>{throw Error("network")}),/network/);
  assert.deepEqual(delays,[]);
});
test("abort cancels pending scan and long Retry-After prevents manual bypass",async t=>{
  const {gate,controller}=setup(t);
  await assert.rejects(gate.submit(async()=>limited("600")),/429/);
  await assert.rejects(gate.ready(true),/대기/);
  controller.abort();
  await assert.rejects(gate.ready());
});
