import test from "node:test";
import assert from "node:assert/strict";
import {assignmentsFor,scopedRows} from "../lib/report-handoff";

const staff=[{id:"1",name:"가",department:"교수부"},{id:"2",name:"나",department:"교수부"}];
const classes=["수금","화목"];
const rows=classes.map((className,i)=>({className,userId:String(i+1)}));
test("assign each class independently and remove an assignment",()=>{
  assert.deepEqual(assignmentsFor(rows,classes,staff).map(a=>a.name),["가","나"]);
  assert.deepEqual(assignmentsFor([rows[0],{...rows[1],userId:""}],classes,staff).map(a=>a.className),["수금"]);
});
test("reject stale classes, duplicate classes and inactive accounts",()=>{
  assert.throws(()=>assignmentsFor(rows,["다른 반","화목"],staff));
  assert.throws(()=>assignmentsFor([rows[0],rows[0]],classes,staff));
  assert.throws(()=>assignmentsFor(rows,classes,staff.slice(0,1)));
});
test("exact class only, no fallback to other classes",()=>{
  assert.deepEqual(scopedRows(rows,"수금"),[rows[0]]);
  assert.deepEqual(scopedRows(rows,"수"),[]);
  assert.equal(scopedRows(rows),rows);
});
