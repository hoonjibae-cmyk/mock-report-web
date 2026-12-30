import {authorizeApi} from '@/lib/api-auth';
import {newsletterScope} from '@/lib/newsletter-directory';
import type {CurrentUser} from '@/lib/auth';
import {getSupabaseAdmin} from '@/lib/supabase-admin';
import {newsletterKey,applyNewsletterChanges,previousMonth,previousAwardCriteria,type NewsletterStore} from '@/lib/monthly-newsletter';
import {readMonthlyNewsletters} from '@/lib/monthly-newsletter-store';
export const runtime='nodejs';export const dynamic='force-dynamic';
async function context(user:CurrentUser,month:string){
 newsletterKey(month);
 const current=await readMonthlyNewsletters(month);
 const scope=await newsletterScope(user,month,current.value);
 let previous:NewsletterStore={classes:{}};try{previous=(await readMonthlyNewsletters(previousMonth(month))).value;}catch{/* Prior criteria are optional; never prevent this month's notice. */}
 // 담임의 다른 반에만 기록된 지난달 선발 기준은 담당 교사에게 공유하지 않는다.
 if(scope.classes.some(c=>c.isSupport)){
  const allowed=new Set(scope.classes.map(c=>c.className));
  previous={classes:Object.fromEntries(Object.entries(previous.classes??{}).filter(([name,e])=>
   allowed.has(name)||e.published?.teacher===user.displayName))};
 }
 return {...scope,previous,...current};
}
function response(data:Awaited<ReturnType<typeof context>>){const allowed=new Set(data.classes.map(c=>c.className));return {classes:data.classes,warning:data.warning,entries:Object.fromEntries(Object.entries(data.value.classes??{}).filter(([name])=>allowed.has(name))),previousCriteria:Object.fromEntries(data.classes.map(c=>[c.teacher,previousAwardCriteria(data.previous,c.teacher)])),revision:data.revision};}
export async function GET(req:Request){const auth=await authorizeApi('viewReports');if(auth.response)return auth.response;try{return Response.json(response(await context(auth.user,new URL(req.url).searchParams.get('month')??'')),{headers:{'Cache-Control':'no-store'}});}catch(e){return Response.json({error:e instanceof Error?e.message:'조회 실패'},{status:400});}}
export async function PUT(req:Request){
 const auth=await authorizeApi('createReports');if(auth.response)return auth.response;
 try{
  const raw=await req.text();if(raw.length>500000)return Response.json({error:'안내문이 너무 큽니다.'},{status:413});
  const input=JSON.parse(raw),data=await context(auth.user,input.month),names=input.classes;
  if(!Array.isArray(names)||!names.length||names.length>100||names.some(n=>typeof n!=='string'||!data.classes.some(c=>c.className===n))||new Set(names).size!==names.length)throw Error('담당 반 중 적용할 반을 선택해 주세요.');
  if(!['save','publish','unpublish'].includes(input.action))throw Error('저장 방식을 확인해 주세요.');
  if(input.revision!==data.revision)return Response.json({error:'다른 선생님이 먼저 저장했습니다. 다시 불러온 뒤 수정해 주세요.'},{status:409});
  const now=new Date().toISOString(),{classes}=applyNewsletterChanges(data.value,data.classes,input,now,data.previous);
  const record={value:{classes},updated_at:now,updated_by:auth.user.username},client=getSupabaseAdmin();
  const query=data.revision?client.from('app_settings').update(record).eq('key',newsletterKey(input.month)).eq('updated_at',data.revision):client.from('app_settings').insert({key:newsletterKey(input.month),...record});
  const saved=await query.select('updated_at').maybeSingle();
  if(saved.error?.code==='23505'||!saved.error&&!saved.data)return Response.json({error:'동시에 저장된 내용이 있습니다. 다시 불러와 주세요.'},{status:409});
  if(saved.error)throw Error('안내문을 저장하지 못했습니다.');
  return Response.json(response({...data,value:{classes},revision:saved.data!.updated_at}),{headers:{'Cache-Control':'no-store'}});
 }catch(e){return Response.json({error:e instanceof Error?e.message:'저장 실패'},{status:400});}
}
