import test from 'node:test';import assert from 'node:assert/strict';import {createHmac} from 'node:crypto';
import {verifyAssignmentSignature,assignmentThread,assignmentCommentChunks} from '../lib/assignment-completed';
test('only a fresh assignment-purpose signature is accepted',()=>{
 const key='x'.repeat(32),now=Date.now(),timestamp=String(now),body='{}';
 const signature=createHmac('sha256',key).update(`classfit-assignment:v1:${timestamp}:${body}`).digest('hex');
 assert.equal(verifyAssignmentSignature(body,timestamp,signature,key,now),true);
 assert.equal(verifyAssignmentSignature('changed',timestamp,signature,key,now),false);
 assert.equal(verifyAssignmentSignature(body,timestamp,signature,key,now+90001),false);
 assert.equal(verifyAssignmentSignature(body,timestamp,signature,undefined,now),false);
});
test('bulk students route to their original bulk root and fit together in one comment',()=>{
 assert.equal(assignmentThread({image_token:'individual'}),'individual');
 assert.equal(assignmentThread({image_token:'individual',notification_batch_id:'bulk'}),'bulk');
 const students=Array.from({length:18},(_,i)=>({name:`학생${i}`,className:'예비 M5 화목'}));
 const comments=assignmentCommentChunks(new Map([['bulk',students]]),'event');
 assert.equal(comments.length,1);assert.equal(comments[0].students.length,18);assert.equal(comments[0].threadId,'bulk');
 const long=students.map(s=>({...s,className:'반'.repeat(150)})),chunks=assignmentCommentChunks(new Map([['bulk',long]]),'event');
 assert.ok(chunks.length>1);assert.equal(chunks.flatMap(c=>c.students).length,18);
 assert.equal(new Set(chunks.map(c=>c.eventId)).size,chunks.length);
});
