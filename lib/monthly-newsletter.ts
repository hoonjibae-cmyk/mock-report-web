export type MonthlyNewsletter={month:string;teacher:string;announcement:string;bestStudents:string;nextGoals:string;bestCriteria:string;schedule:string};
export type NewsletterEntry={draft:MonthlyNewsletter;published:MonthlyNewsletter|null;updatedAt:string};
export type NewsletterStore={classes:Record<string,NewsletterEntry>};
export function monthKey(value:string){
 if(/^\d{4}-\d{2}(?:-\d{2})?$/.test(value)){const month=value.slice(0,7);return /^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(month)?month:null;}
 const date=new Date(value);return Number.isFinite(date.getTime())?new Date(date.getTime()+9*3600000).toISOString().slice(0,7):null;
}
export function nextMonth(month:string){const [year,m]=month.split('-').map(Number);return `${year+(m===12?1:0)}-${String(m===12?1:m+1).padStart(2,'0')}`;}
export function newsletterKey(month:string){if(monthKey(month)!==month)throw Error('안내 대상 월을 확인해 주세요.');return 'monthly_newsletter_v1:'+month;}
export function validateNewsletter(value:unknown,month:string,teacher:string):MonthlyNewsletter{
 if(!value||typeof value!=='object')throw Error('월말 안내문을 확인해 주세요.');
 const v=value as Record<string,unknown>,limits={announcement:3000,bestStudents:300,nextGoals:1000,bestCriteria:1000,schedule:2000},out:Record<string,string>={};
 for(const [key,max] of Object.entries(limits)){if(typeof v[key]!=='string'||v[key].length>max)throw Error(`안내문 입력 길이를 확인해 주세요. (${key}: ${max}자 이하)`);out[key]=(v[key] as string).trim();}
 return {month,teacher,...out} as MonthlyNewsletter;
}
export function newsletterHasText(value:MonthlyNewsletter){return !!(value.announcement||value.bestStudents||value.nextGoals||value.bestCriteria||value.schedule);}
export function selectPublishedNewsletter(store:NewsletterStore|null|undefined,month:string,className:string,examType:string){
 if(examType!=='monthly'||!className.trim())return null;
 const value=store?.classes?.[className.trim()]?.published;
 return value?.month===month&&newsletterHasText(value)?value:null;
}
export function newsletterSections(value:MonthlyNewsletter){
 const current=Number(value.month.slice(5)),next=Number(nextMonth(value.month).slice(5));
 return [{key:'announcement',title:'담임 안내사항',text:value.announcement},{key:'bestStudents',title:`${current}월 BEST 학생`,text:value.bestStudents},{key:'nextGoals',title:`${next}월 학습 목표`,text:value.nextGoals},{key:'bestCriteria',title:`${next}월 BEST 학생 선발 기준`,text:value.bestCriteria},{key:'schedule',title:`${next}월 학사일정`,text:value.schedule}].filter(s=>s.text);
}
/** Split prose before A4 layout planning; a long notice must never be squeezed into one page. */
export function newsletterPrintSections(value:MonthlyNewsletter){return newsletterSections(value).flatMap(section=>{
 const chunks:string[]=[];let chunk='';
 for(const line of section.text.split('\n')){for(let start=0;start<Math.max(1,line.length);start+=80){const part=line.slice(start,start+80);if(chunk.length+part.length>650||chunk.split('\n').length>=12){chunks.push(chunk);chunk='';}chunk+=(chunk?'\n':'')+part;}}
 if(chunk)chunks.push(chunk);return chunks.map((text,i)=>({...section,title:section.title+(i?' (계속)':''),text}));
 });}
export function newsletterClasses(displayName:string,admin:boolean,classes:Array<{className:string;teacher:string}>){
 const key=(s:string)=>s.toLowerCase().replace(/\s+/g,'');
 return [...new Map(classes.filter(c=>c.className.trim()&&(admin||key(c.teacher)===key(displayName)&&!!key(displayName))).map(c=>[c.className.trim(),c])).values()].sort((a,b)=>a.className.localeCompare(b.className,'ko'));
}
export function applyNewsletterChanges(store:NewsletterStore,allowed:Array<{className:string;teacher:string}>,input:{month:string;classes:string[];action:string;content:unknown;bestStudents?:Record<string,string>},now:string):NewsletterStore{
 newsletterKey(input.month);
 if(!Array.isArray(input.classes)||!input.classes.length||input.classes.length>100||input.classes.some(n=>typeof n!=='string'||!allowed.some(c=>c.className===n))||new Set(input.classes).size!==input.classes.length)throw Error('담당 반 중 적용할 반을 선택해 주세요.');
 if(!['save','publish','unpublish'].includes(input.action))throw Error('저장 방식을 확인해 주세요.');
 const classes={...(store.classes??{})};
 for(const name of input.classes){
  if(input.action==='unpublish'){if(classes[name])classes[name]={...classes[name],published:null,updatedAt:now};continue;}
  const draft=validateNewsletter({...input.content as object,bestStudents:input.bestStudents?.[name]??''},input.month,allowed.find(c=>c.className===name)!.teacher);
  if(input.action==='publish'&&!newsletterHasText(draft))throw Error('공개할 안내 내용을 작성해 주세요.');
  classes[name]={draft,published:input.action==='publish'?draft:classes[name]?.published??null,updatedAt:now};
 }
 return {classes};
}
