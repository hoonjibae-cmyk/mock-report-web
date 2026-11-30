type Note={id?:unknown;studentId?:unknown;content?:unknown;author?:unknown;createdAt?:unknown;category?:unknown};
type Student={reportId?:string;removed?:boolean;studentCardId?:unknown;cardNo?:string;admissionConsultations?:Note[]};
/** Same day in the preceding calendar month, clamped to that month's last day (KST). */
export function consultationCutoff(now:number){
 const d=new Date(now+9*3600000),day=d.getUTCDate();d.setUTCDate(1);d.setUTCMonth(d.getUTCMonth()-1);
 const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0)).getUTCDate();d.setUTCDate(Math.min(day,last));return d.getTime()-9*3600000;
}
const escape=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
export function placementConsultations(state:{students?:Student[]},reportId:string,name:string,now=Date.now()){
 const matches=state.students?.filter(s=>s.reportId===reportId&&!s.removed)??[];
 if(matches.length!==1)return {inline:'',comments:[] as string[]};
 const s=matches[0],studentId=String(s.studentCardId??s.cardNo?.match(/^sc([1-9]\d*)$/)?.[1]??'');
 if(!/^[1-9]\d*$/.test(studentId))return {inline:'',comments:[] as string[]};
 const seen=new Set<string>(),cutoff=consultationCutoff(now);
 // admissionConsultations is the Student Card API's category='입학상담' projection; never read notes.
 const notes=(Array.isArray(s.admissionConsultations)?s.admissionConsultations:[]).filter(n=>{
  const id=String(n.id??''),at=Date.parse(String(n.createdAt??''));
  if(String(n.studentId)!==studentId||n.category!==undefined&&n.category!=='입학상담'||!id||seen.has(id)||typeof n.content!=='string'||!n.content.trim()||!Number.isFinite(at)||at<cutoff||at>now)return false;
  seen.add(id);return true;
 }).sort((a,b)=>Date.parse(String(b.createdAt))-Date.parse(String(a.createdAt))||String(a.id).localeCompare(String(b.id)));
 const texts=notes.map(n=>{
  const time=new Date(Date.parse(String(n.createdAt))+9*3600000).toISOString().slice(0,16).replace('T',' ');
  return `입학상담 · ${name}\n${time} (한국시간) · ${String(n.author??'').trim()||'작성자 미상'}\n${String(n.content).trim()}`;
 });
 const full=texts.join('\n\n');
 // Plain text comments retain the entire source, without triggering Slack mentions.
 const comments=texts.flatMap(t=>{const chunks:string[]=[];for(let i=0;i<t.length;i+=2400)chunks.push(t.slice(i,i+2400));return chunks;});
 return {inline:full.length<=1400?escape(full):`입학상담 ${notes.length}건 · 상세 내용은 이 메시지의 댓글에서 확인하세요.`,comments:full.length<=1400?[]:comments,allComments:comments};
}
