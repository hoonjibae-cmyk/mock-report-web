import test from 'node:test';
import assert from 'node:assert/strict';
import {summarySignature,summaryUrl,validSummarySignature} from '../lib/placement-image-signature';

test('saved results keep authentic historical links; expired links cannot access mutable reports',()=>{
 process.env.AUTH_SECRET='image-test-secret';
 const token='fdd60e7e-908c-40b5-9022-a9952524e4f3',expired=Date.now()-30*86400000,signature=summarySignature(token,expired);
 assert.equal(validSummarySignature(token,expired,signature,true),true);
 assert.equal(validSummarySignature(token,expired,signature),false);
 assert.equal(validSummarySignature('735463d3-142f-413c-8f7b-017c37a3e467',expired,signature,true),false);
 assert.equal(validSummarySignature(token,expired+1,signature,true),false);
});
test('new links are durable only for immutable snapshots; malformed capabilities fail closed',()=>{
 process.env.AUTH_SECRET='image-test-secret';
 const token='fdd60e7e-908c-40b5-9022-a9952524e4f3',url=new URL(summaryUrl(token)),signature=url.searchParams.get('signature')!;
 assert.equal(url.searchParams.get('expires'),'0');
 assert.equal(validSummarySignature(token,0,signature,true),true);
 assert.equal(validSummarySignature(token,0,signature),false);
 for(const expires of [-1,NaN,0.5,Date.now()+9*86400000])assert.equal(validSummarySignature(token,expires,summarySignature(token,expires),true),false);
 assert.equal(validSummarySignature(token,0,'x'.repeat(64),true),false);
 delete process.env.AUTH_SECRET;
 assert.equal(validSummarySignature(token,0,signature,true),false);
});
test('legacy unexpired links continue to authenticate the fallback',()=>{
 process.env.AUTH_SECRET='image-test-secret';const expires=Date.now()+86400000;
 assert.equal(validSummarySignature('legacy',expires,summarySignature('legacy',expires)),true);
});
