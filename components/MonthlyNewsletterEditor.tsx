'use client';
import {useEffect,useState} from 'react';
import {monthKey,newsletterClassGroups,type NewsletterClass,type MonthlyNewsletter,type NewsletterEntry} from '@/lib/monthly-newsletter';
import MonthlyNewsletterReport from './MonthlyNewsletterReport';
type Data={classes:NewsletterClass[];warning?:string;entries:Record<string,NewsletterEntry>;revision:string|null;previousCriteria?:Record<string,string>};
const empty={announcement:'',nextGoals:'',bestCriteria:'',schedule:'',bestStudents:'',announcementEnabled:false,nextGoalsEnabled:false};
const editing=(v:MonthlyNewsletter)=>({...empty,...v,announcementEnabled:v.announcementEnabled??!!v.announcement,nextGoalsEnabled:v.nextGoalsEnabled??!!v.nextGoals});
export default function MonthlyNewsletterEditor({initialMonth,canEdit}:{initialMonth:string;canEdit:boolean}){
 const [month,setMonth]=useState(initialMonth),[data,setData]=useState<Data|null>(null),[selected,setSelected]=useState<string[]>([]),[content,setContent]=useState(empty),[busy,setBusy]=useState(false),[error,setError]=useState(''),[message,setMessage]=useState(''),[dirty,setDirty]=useState(false),[reload,setReload]=useState(0);
 useEffect(()=>{const controller=new AbortController();setData(null);setError('');setMessage('');setBusy(true);
  fetch(`/api/admin/monthly-newsletters?month=${encodeURIComponent(month)}`,{signal:controller.signal,cache:'no-store'}).then(async r=>{const value=await r.json();if(!r.ok)throw Error(value.error);return value as Data;}).then(value=>{
   setData(value);const first=value.classes[0]?.className;setSelected(first?[first]:[]);setContent(first&&value.entries[first]?editing(value.entries[first].draft):empty);setDirty(false);
  }).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setBusy(false);});return ()=>controller.abort();
 },[month,reload]);
 const update=(patch:Partial<typeof empty>)=>{setContent(p=>({...p,...patch}));setDirty(true);setMessage('');};
 const hasSupport=data?.classes.some(c=>c.isSupport)??false;
 const groups=data?(hasSupport?newsletterClassGroups(data.classes):[data.classes]):[];
 function choose(group:NewsletterClass[],names:string[]){
  if(!data)return;
  if(hasSupport&&(!selected.length||!group.some(c=>c.className===selected[0]))){
   if(dirty&&!window.confirm('저장하지 않은 내용이 있습니다. 선택한 반의 안내문을 불러올까요?'))return;
   const entry=data.entries[names[0]];
   setContent(entry?editing(entry.draft):empty);
   setDirty(false);
  }
  setSelected(names);setMessage('');setError('');
 }
 async function save(action:string){
  if(!data)return;
  const shared=selected.filter(name=>data.entries[name]&&data.classes.some(c=>c.className===name&&c.isSupport));
  if(shared.length&&!window.confirm('담임 선생님과 공유하는 다음 반의 기존 안내문을 현재 내용으로 바꿀까요?\n'+shared.join(', ')))return;
  setBusy(true);setError('');setMessage('');try{
  const r=await fetch('/api/admin/monthly-newsletters',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({month,revision:data.revision,classes:selected,content,action})}),value=await r.json();if(!r.ok)throw Error(value.error);setData(value);setDirty(false);setMessage(`${selected.length}개 반 안내문을 저장했습니다. 성적표에 자동으로 포함됩니다.`);
 }catch(e){setError(e instanceof Error?e.message:'저장 실패');}finally{setBusy(false);}}
 const preview:MonthlyNewsletter={...content,month,teacher:data?.classes.find(c=>c.className===selected[0])?.teacher??'',awardCriteria:data?.previousCriteria?.[data?.classes.find(c=>c.className===selected[0])?.teacher??'']??''};
 return <section className="panel monthly-newsletter-editor">
  <div className="newsletter-editor-heading"><div><p className="eyebrow">월말 안내문</p><h2>반별 소식을 성적표에 함께 담기</h2><p className="subtle">월별로 한 번 작성하면 같은 달 월말평가 성적표에 공통 적용됩니다. 저장한 안내문은 별도 공개 절차 없이 성적표에 자동으로 포함됩니다.</p></div><label>안내 대상 월<input type="month" value={month} disabled={busy} onChange={e=>{if(monthKey(e.target.value)===e.target.value&&(!dirty||window.confirm('저장하지 않은 내용을 두고 다른 달로 이동할까요?'))){setMonth(e.target.value);}}}/></label></div>
  {error&&<p className="form-error block" role="alert">{error}</p>}{message&&<p className="status-message" role="status">{message}</p>}
  {!data?<p>안내문을 불러오는 중입니다. <button type="button" disabled={busy} onClick={()=>setReload(n=>n+1)}>다시 불러오기</button></p>:<>
   {data.warning&&<p className="form-error block" role="alert">{data.warning}</p>}
   <fieldset disabled={busy||!canEdit}>
    <legend>적용할 담당 반</legend>
    {hasSupport&&<p className="subtle">담당 반의 안내문은 담임 선생님과 함께 사용합니다. 다른 담임의 반을 선택하면 작성 대상이 전환됩니다.</p>}
    {groups.map(group=>{
     const first=group[0];
     if(!first)return null;
     const label=first.isSupport?'담당 반 · 담임 '+first.teacher:'담임 반';
     return <div key={first.teacher} className={hasSupport?'newsletter-assignment-group':undefined}>
      <div className="newsletter-scope-actions">
       {hasSupport&&<strong>{label} <span>{group.length}개</span></strong>}
       <button type="button" aria-label={hasSupport?label+' 전체 선택':undefined} onClick={()=>choose(group,group.map(c=>c.className))}>{hasSupport?'전체 선택':'표시된 담당 반 전체 선택'}</button>
       <button type="button" disabled={!group.some(c=>selected.includes(c.className))} onClick={()=>setSelected([])}>선택 해제</button>
      </div>
      <div className="newsletter-class-options">
       {group.map(c=><label key={c.className}>
        <input type="checkbox" checked={selected.includes(c.className)} onChange={e=>{
         if(!e.target.checked){setSelected(p=>p.filter(n=>n!==c.className));return;}
         const names=selected.filter(n=>group.some(item=>item.className===n));
         choose(group,[...names,c.className]);
        }}/>
        <span>{c.className}<small>{!hasSupport&&c.teacher+' · '}{data.entries[c.className]?'저장됨':'미작성'}</small></span>
       </label>)}
      </div>
     </div>;
    })}
    {!data.classes.length&&<p>현재 계정에 연결된 담당 반이 없습니다.</p>}
   </fieldset>
   <p className="subtle">선택한 {selected.length}개 반의 공통 내용이 아래 작성한 내용으로 저장됩니다. BEST 학생은 담임 기준으로 선정하며 선택한 반 모두에 동일하게 표시됩니다. 같은 담임의 반끼리 선택해 주세요.</p>
   <fieldset disabled={busy||!canEdit}><legend>공통 안내 내용</legend><label className="newsletter-toggle"><input type="checkbox" role="switch" checked={content.announcementEnabled} onChange={e=>update({announcementEnabled:e.target.checked})}/>담임 안내사항 사용</label><p className="subtle">비활성화하면 안내문에서 제외됩니다. 활성화한 경우 내용을 입력해 주세요.</p><label>담임 안내사항<textarea disabled={!content.announcementEnabled} rows={6} maxLength={3000} value={content.announcement} onChange={e=>update({announcement:e.target.value})} placeholder="학습 과정, 학기 마무리, 다음 달 수업 안내 등을 작성하세요."/></label><div className="newsletter-editor-grid"><div><label className="newsletter-toggle"><input type="checkbox" role="switch" checked={content.nextGoalsEnabled} onChange={e=>update({nextGoalsEnabled:e.target.checked})}/>다음 달 학습 목표 사용</label><p className="subtle">비활성화하면 안내문에서 제외됩니다. 활성화한 경우 내용을 입력해 주세요.</p><label>다음 달 학습 목표<textarea disabled={!content.nextGoalsEnabled} rows={4} maxLength={1000} value={content.nextGoals} onChange={e=>update({nextGoals:e.target.value})}/></label></div><label>다음 달 BEST 학생 선발 기준<textarea rows={4} maxLength={1000} value={content.bestCriteria} onChange={e=>update({bestCriteria:e.target.value})}/></label></div><label>다음 달 학사일정<textarea rows={5} maxLength={2000} value={content.schedule} onChange={e=>update({schedule:e.target.value})} placeholder="날짜 · 행사명 순으로 한 줄씩 작성하세요."/></label></fieldset>
   <fieldset disabled={busy||!canEdit}><legend>이번 달 BEST 학생 · 담임별 선정</legend><p className="subtle">담당 반 전체에서 한 명 또는 두 명을 입력하세요. 수상자가 없으면 공란으로 두세요. 안내문에는 ‘-’로 표시됩니다.</p>{[0,1].map(i=><label key={i}>수상 학생 {i+1}{i===1?' (선택)':''}<input maxLength={60} value={content.bestStudents.split('\n')[i]??''} onChange={e=>{const names=content.bestStudents.split('\n');names[i]=e.target.value;update({bestStudents:names.slice(0,2).join('\n')});}}/></label>)}<p className="subtle">지난달 저장한 선발 기준: {preview.awardCriteria||'불러온 기준이 없습니다. 수상자 이름만 표시됩니다.'}</p></fieldset>
   <p className="subtle">필수: 다음 달 BEST 학생 선발 기준·학사일정, 활성화한 선택 항목의 내용. 성적표 생성·발송 시 누락 항목을 경고합니다. 작성 중에도 저장할 수 있습니다.</p>
   <div className="newsletter-save-actions"><button type="button" className="button primary" disabled={busy||!canEdit||!selected.length} onClick={()=>save('save')}>안내문 저장 · 성적표 자동 포함</button><button type="button" disabled={busy} onClick={()=>{if(!dirty||window.confirm('저장하지 않은 내용을 버리고 다시 불러올까요?'))setReload(n=>n+1);}}>서버 내용 다시 불러오기</button></div>
   <label>기존 반 안내문을 편집기에 불러오기<select value="" disabled={busy} onChange={e=>{const entry=data.entries[e.target.value];if(entry&&(!dirty||window.confirm('편집 중인 공통 내용을 선택한 반의 초안으로 바꿀까요?'))){setContent(editing(entry.draft));setSelected([e.target.value]);setDirty(false);setMessage('');}}}><option value="">작성된 반 선택</option>{data.classes.filter(c=>data.entries[c.className]).map(c=><option key={c.className} value={c.className}>{c.className}</option>)}</select></label>
   {selected.length>0&&<details className="newsletter-preview"><summary>성적표 안내문 미리보기 · {selected[0]}</summary><MonthlyNewsletterReport value={preview} className={selected[0]}/></details>}
  </>}
 </section>;
}
