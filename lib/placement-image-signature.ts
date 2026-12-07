import {createHmac,timingSafeEqual} from 'node:crypto';

export function summarySignature(token:string,expires:number){return createHmac('sha256',process.env.AUTH_SECRET??'').update(`placement-summary:${token}:${expires}`).digest('hex');}
// expires=0 is a durable capability for an immutable, saved result only.
// Historical expiring links also remain authentic after expiry, but must never
// grant access to the mutable legacy report fallback after that point.
export function validSummarySignature(token:string,expires:number,signature:string,immutable=false){
  if(!process.env.AUTH_SECRET||!Number.isSafeInteger(expires)||expires<0||!immutable&&(expires===0||expires<Date.now())||expires>Date.now()+8*86400000||!/^[a-f0-9]{64}$/.test(signature))return false;
  const a=Buffer.from(signature),b=Buffer.from(summarySignature(token,expires));return timingSafeEqual(a,b);
}
export function summaryUrl(token:string){const expires=0;return `https://report.yussam.com/api/placement/summary/${token}?expires=${expires}&signature=${summarySignature(token,expires)}`;}
