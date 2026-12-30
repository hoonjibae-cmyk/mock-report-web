export type MonthlyNewsletter={enabled?:boolean;bestCriteriaEnabled?:boolean;scheduleEnabled?:boolean;month:string;teacher:string;announcement:string;bestStudents:string;nextGoals:string;bestCriteria:string;schedule:string;announcementEnabled?:boolean;nextGoalsEnabled?:boolean;awardCriteria?:string};
export type NewsletterEntry={draft:MonthlyNewsletter;published:MonthlyNewsletter|null;updatedAt:string};
export type NewsletterStore={classes:Record<string,NewsletterEntry>};
export function monthKey(value:string){
 if(/^\d{4}-\d{2}(?:-\d{2})?$/.test(value)){const month=value.slice(0,7);return /^(?:19|20|21)\d{2}-(?:0[1-9]|1[0-2])$/.test(month)?month:null;}
 const date=new Date(value);return Number.isFinite(date.getTime())?new Date(date.getTime()+9*3600000).toISOString().slice(0,7):null;
}
export function nextMonth(month:string){const [year,m]=month.split('-').map(Number);return `${year+(m===12?1:0)}-${String(m===12?1:m+1).padStart(2,'0')}`;}
export function previousMonth(month:string){const [year,m]=month.split('-').map(Number);return `${year-(m===1?1:0)}-${String(m===1?12:m-1).padStart(2,'0')}`;}
const teacherKey=(name:string)=>name.trim().replace(/\s+/g,'').toLowerCase();
export function previousAwardCriteria(store:NewsletterStore,teacher:string){
 const published=Object.values(store.classes??{}).filter(e=>e.published&&e.published.enabled!==false&&e.published.bestCriteriaEnabled!==false&&teacherKey(e.published.teacher)===teacherKey(teacher)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 return published[0]?.published?.bestCriteria??'';
}
export function newsletterKey(month:string){if(monthKey(month)!==month)throw Error('안내 대상 월을 확인해 주세요.');return 'monthly_newsletter_v1:'+month;}
export function validateNewsletter(value:unknown,month:string,teacher:string):MonthlyNewsletter{
 if(!value||typeof value!=='object')throw Error('월말 안내문을 확인해 주세요.');
 const v=value as Record<string,unknown>,limits={announcement:3000,bestStudents:300,nextGoals:1000,bestCriteria:1000,schedule:2000},out:Record<string,string>={};
 for(const [key,max] of Object.entries(limits)){if(typeof v[key]!=='string'||v[key].length>max)throw Error(`안내문 입력 길이를 확인해 주세요. (${key}: ${max}자 이하)`);out[key]=(v[key] as string).trim();}
 for(const key of ['enabled','bestCriteriaEnabled','scheduleEnabled']){
  if(v[key]!==undefined&&typeof v[key]!=='boolean')throw Error('안내 항목의 사용 여부를 확인해 주세요.');
 }
 const flags={enabled:v.enabled!==false,bestCriteriaEnabled:v.bestCriteriaEnabled!==false,scheduleEnabled:v.scheduleEnabled!==false,announcementEnabled:v.announcementEnabled===undefined?!!out.announcement:v.announcementEnabled,nextGoalsEnabled:v.nextGoalsEnabled===undefined?!!out.nextGoals:v.nextGoalsEnabled};
 if(typeof flags.announcementEnabled!=='boolean'||typeof flags.nextGoalsEnabled!=='boolean')throw Error('안내 항목의 활성화 여부를 확인해 주세요.');
 const names=out.bestStudents.split('\n').map(n=>n.trim()).filter(Boolean);
 if(names.length>2||names.some(n=>n.length>60))throw Error('BEST 학생은 이름을 한 줄에 한 명씩, 최대 두 명까지 입력해 주세요.');
 return {month,teacher,...out,...flags,bestStudents:names.join('\n'),awardCriteria:typeof v.awardCriteria==='string'?v.awardCriteria:''} as MonthlyNewsletter;
}
export function newsletterHasText(value:MonthlyNewsletter){return !!(value.announcement||value.bestStudents||value.nextGoals||value.bestCriteria||value.schedule);}
export function newsletterMissing(value:MonthlyNewsletter|null|undefined):string[]{
 if(!value)return ['월말 안내문 작성'];
 if(value.enabled===false)return [];
 return [value.bestCriteriaEnabled!==false&&!value.bestCriteria.trim()?'다음 달 BEST 학생 선발 기준':'',value.scheduleEnabled!==false&&!value.schedule.trim()?'다음 달 학사일정':'',value.announcementEnabled&&!value.announcement.trim()?'담임 안내사항':'',value.nextGoalsEnabled&&!value.nextGoals.trim()?'다음 달 학습 목표':''].filter(Boolean);
}
// Never infer an exemption for unassigned or mixed exams.
export function examNewsletterExcluded(store:NewsletterStore|null|undefined,month:string,classes:readonly string[]=[]){
 return classes.length>0&&classes.every(name=>{
  const draft=store?.classes?.[name.trim()]?.draft;
  return !!name.trim()&&draft?.month===month&&draft.enabled===false;
 });
}
export function classNewsletterMissing(store:NewsletterStore,month:string,name:string){
 const draft=store.classes?.[name.trim()]?.draft;
 if(draft?.month===month&&draft.enabled===false)return [];
 return newsletterMissing(selectPublishedNewsletter(store,month,name,'monthly'));
}
export function selectPublishedNewsletter(store:NewsletterStore|null|undefined,month:string,className:string,examType:string){
 if(examType!=='monthly'||!className.trim())return null;
 const entry=store?.classes?.[className.trim()];
 const value=entry?.draft??entry?.published;
 return value?.month===month&&value.enabled!==false&&(newsletterHasText(value)||(value.bestCriteriaEnabled===false&&value.scheduleEnabled===false))?value:null;
}
export function newsletterSections(value:MonthlyNewsletter){
 if(value.enabled===false)return [];
 const current=Number(value.month.slice(5)),next=Number(nextMonth(value.month).slice(5));
 const award=value.bestStudents?(value.bestStudents+(value.awardCriteria?`\n\n선발 기준 · ${value.awardCriteria}`:'')):'-';
 return [{key:'announcement',title:'담임 안내사항',text:value.announcementEnabled===false?'':value.announcement},{key:'bestStudents',title:`${current}월 BEST 학생`,text:award},{key:'nextGoals',title:`${next}월 학습 목표`,text:value.nextGoalsEnabled===false?'':value.nextGoals},{key:'bestCriteria',title:`${next}월 BEST 학생 선발 기준`,text:value.bestCriteriaEnabled===false?'':value.bestCriteria},{key:'schedule',title:`${next}월 학사일정`,text:value.scheduleEnabled===false?'':value.schedule}].filter(s=>s.text);
}
/** Split prose before A4 layout planning; a long notice must never be squeezed into one page. */
export function newsletterPrintSections(value:MonthlyNewsletter){return newsletterSections(value).flatMap(section=>{
 const chunks:string[]=[];let chunk='';
 for(const line of section.text.split('\n')){for(let start=0;start<Math.max(1,line.length);start+=80){const part=line.slice(start,start+80);if(chunk.length+part.length>650||chunk.split('\n').length>=12){chunks.push(chunk);chunk='';}chunk+=(chunk?'\n':'')+part;}}
 if(chunk)chunks.push(chunk);return chunks.map((text,i)=>({...section,title:section.title+(i?' (계속)':''),text}));
 });}
export type NewsletterClass = {className: string; teacher: string; isExamClass?: boolean; isSupport?: boolean};

export function newsletterClassGroups(classes: NewsletterClass[]) {
 const grouped = new Map<string, NewsletterClass[]>();
 for (const item of classes) {
  const key = teacherKey(item.teacher);
  if (!grouped.has(key)) grouped.set(key, []);
  grouped.get(key)!.push(item);
 }
 return [...grouped.values()];
}

export function newsletterClasses(displayName:string,admin:boolean,classes:Array<{className:string;teacher:string}>){
 const key=(s:string)=>s.toLowerCase().replace(/\s+/g,'');
 return [...new Map(classes.filter(c=>c.className.trim()&&(admin||key(c.teacher)===key(displayName)&&!!key(displayName))).map(c=>[c.className.trim(),c])).values()].sort((a,b)=>a.className.localeCompare(b.className,'ko'));
}
export function applyNewsletterChanges(store:NewsletterStore,allowed:Array<{className:string;teacher:string}>,input:{month:string;classes:string[];action:string;content:unknown},now:string,previous:NewsletterStore={classes:{}}):NewsletterStore{
 newsletterKey(input.month);
 if(!Array.isArray(input.classes)||!input.classes.length||input.classes.length>100||input.classes.some(n=>typeof n!=='string'||!allowed.some(c=>c.className===n))||new Set(input.classes).size!==input.classes.length)throw Error('담당 반 중 적용할 반을 선택해 주세요.');
 if(!['save','publish','unpublish'].includes(input.action))throw Error('저장 방식을 확인해 주세요.');
 const teachers=new Set(input.classes.map(name=>teacherKey(allowed.find(c=>c.className===name)!.teacher)));
 if(teachers.size!==1||teachers.has(''))throw Error('같은 담임의 반끼리 선택해 주세요.');
 const classes={...(store.classes??{})};
 for(const name of input.classes){
  if(input.action==='unpublish'){if(classes[name])classes[name]={...classes[name],published:null,updatedAt:now};continue;}
  const teacher=allowed.find(c=>c.className===name)!.teacher;
  // A bulk opt-out must retain each class's own saved text.
  if((input.content as {enabled?:unknown}|null)?.enabled===false){
   const prior=classes[name]?.draft;
   const draft=validateNewsletter({...(prior??{announcement:'',bestStudents:'',nextGoals:'',bestCriteria:'',schedule:''}),enabled:false},input.month,teacher);
   classes[name]={draft,published:null,updatedAt:now};
   continue;
  }
  const draft=validateNewsletter({...input.content as object,awardCriteria:previousAwardCriteria(previous,teacher)},input.month,teacher);
  if(input.action==='publish'&&((draft.announcementEnabled&&!draft.announcement)||(draft.nextGoalsEnabled&&!draft.nextGoals)))throw Error('활성화한 담임 안내사항과 학습 목표의 내용을 입력하거나 해당 항목을 비활성화해 주세요.');
  if(input.action==='publish'&&!newsletterHasText(draft))throw Error('공개할 안내 내용을 작성해 주세요.');
  classes[name]={draft,published:draft,updatedAt:now};
 }
 return {classes};
}

/** A single original class is unambiguous even after a student transfers.
 * For mixed exams, never display another class's notice by guessing. */
export function examNoticeClass(classes: readonly string[], studentClass: string) {
 const names = [...new Set(classes.map(n => n.trim()).filter(Boolean))];
 const name = studentClass.trim();
 if (!names.length || names.includes(name)) return name;
 return names.length === 1 ? names[0] : '';
}

type ExamRow = {
 id: string; class_names: unknown; created_by_username: string|null;
 created_by_name: string|null; exam_date: string|null; created_at: string;
};
export function originalNoticeClasses(
 exams: ExamRow[], month: string, viewer: {role:string; username?:string; displayName:string},
 existing: NewsletterStore, current: Set<string>, transferred: (id:string,name:string)=>boolean
): NewsletterClass[] {
 const candidates = new Map<string,NewsletterClass>();
 const blocked = new Set(current);
 for (const e of exams) {
  if (monthKey(e.exam_date ?? e.created_at) !== month || !Array.isArray(e.class_names)) continue;
  for (const raw of e.class_names) {
   if (typeof raw !== 'string' || !raw.trim()) continue;
   const className = raw.trim();
   const entry = existing.classes?.[className];
   const teacher = entry?.draft?.teacher || e.created_by_name?.trim();
   // One shared entry per month/name. Never extend access to another owner's data.
   if (!teacher || (viewer.role !== 'admin' && (
     !viewer.username || e.created_by_username !== viewer.username ||
     e.created_by_name !== viewer.displayName || transferred(e.id,className) ||
     [entry?.draft,entry?.published].some(v=>v && v.teacher !== viewer.displayName)
   ))) {
    blocked.add(className);
    continue;
   }
   candidates.set(className,{className,teacher,isExamClass:true});
  }
 }
 return [...candidates.values()].filter(c=>!blocked.has(c.className));
}
