import test from "node:test";
import assert from "node:assert/strict";
import {pendingPdfs} from "../lib/recoverable-scans";
test("recover only recent distinct PDFs without saved pages",()=>{
 const now=Date.now();
 const pdf=(name:string,age=100000)=>({name,updated_at:new Date(now-age).toISOString(),metadata:{size:365026}});
 const first=pdf("0123456789_a.pdf");
 const files=[first,pdf("0123456789_b.pdf"),pdf("1234567890_c.pdf"),pdf("2234567890_../x.pdf"),pdf("aaaaaaaaaa_d.pdf",0),pdf("bbbbbbbbbb_e.pdf",90000000)];
 assert.deepEqual(pendingPdfs("test",files,[{contentHash:"1234567890ab:p1",scanPath:null}],now),[first.name]);
 assert.deepEqual(pendingPdfs("test",[first],[{contentHash:null,scanPath:"test/"+first.name}],now),[]);
});
