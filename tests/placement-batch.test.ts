import test from 'node:test';
import assert from 'node:assert/strict';
import {placementBatchGroups} from '../lib/placement-batch';
const rows=(n:number,examId='exam')=>Array.from({length:n},(_,i)=>({reportId:`${examId}-${i}`,examId,eligible:true}));
test('신규 9명은 개별, 10명부터 묶음이며 시험과 기존 발송·재시험 요청을 섞지 않는다',()=>{
 assert.deepEqual(placementBatchGroups(rows(9)),[]);assert.equal(placementBatchGroups(rows(10))[0].length,10);
 assert.deepEqual(placementBatchGroups([...rows(9),...rows(9,'other')]),[]);
 assert.deepEqual(placementBatchGroups(rows(10).map((r,i)=>({...r,eligible:i!==0}))),[]);
 assert.deepEqual(placementBatchGroups([...rows(9),...rows(9)]),[]);
 assert.equal(placementBatchGroups(rows(1001))[0].length,1000);
});
