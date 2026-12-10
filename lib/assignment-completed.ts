import {createHmac,timingSafeEqual} from 'node:crypto';
export function verifyAssignmentSignature(body:string,timestamp:string|null,signature:string|null,key:string|undefined,now=Date.now()){
 if(!key||key.length<32||!/^\d{13}$/.test(timestamp??'')||Math.abs(now-Number(timestamp))>90000||! /^[a-f0-9]{64}$/.test(signature??''))return false;
 return timingSafeEqual(Buffer.from(signature!),Buffer.from(createHmac('sha256',key).update(`classfit-assignment:v1:${timestamp}:${body}`).digest('hex')));
}
export function assignmentThread(request:{notification_batch_id?:string|null;image_token:string}){return request.notification_batch_id||request.image_token;}
export function assignmentCommentChunks(groups:Map<string,Array<{name:string;className:string}>>,eventId:string){
 const comments:Array<{threadId:string;eventId:string;students:Array<{name:string;className:string}>}>=[];
 for(const [threadId,students] of groups){
  let chunk:typeof students=[],length=0,index=0;
  const flush=()=>{if(chunk.length)comments.push({threadId,eventId:`${eventId}:${index++}`,students:chunk});chunk=[];length=0;};
  for(const student of students){const size=student.name.length+student.className.length+8;if(length+size>2000||chunk.length>=50)flush();chunk.push(student);length+=size;}flush();
 }
 return comments;
}
