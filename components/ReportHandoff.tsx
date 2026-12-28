"use client";

import {useRef,useState} from "react";
import type {Candidate} from "@/lib/report-handoff";
import type {RecordValue} from "@/lib/report-handoff-store";

export default function ReportHandoff({id,title,classes,initial,staff}:{
  id:string; title:string; classes:string[]; initial?:RecordValue; staff:Candidate[];
}) {
  const modal=useRef<HTMLDialogElement>(null);
  const [current,setCurrent]=useState(initial);
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function save(form:HTMLFormElement) {
    const fields=new FormData(form);
    const rows=classes.map((className,i)=>({className,userId:fields.get("staff"+i)}));
    setBusy(true); setError("");
    try{
      const res=await fetch("/api/admin/omr/exams/"+id+"/handoff",{
        method:"PUT", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({rows,revision:current?.revision??null}),
      });
      const result=await res.json();
      if(!res.ok || !result.revision) throw Error(result.error || "인계 저장 실패");
      setCurrent(result);
      modal.current?.close();
    }catch(e){setError(e instanceof Error?e.message:"인계 저장 실패");}
    finally{setBusy(false);}
  }
  return <div>
    {current?.assignments.map(a=><div key={a.className}>{a.className} → {a.name}</div>)}
    <button type="button" className="button tiny secondary" onClick={()=>{setError("");modal.current?.querySelector("form")?.reset();modal.current?.showModal()}}>반별 인계</button>
    <dialog ref={modal} aria-label="월말평가 반별 인계" style={{border:0,borderRadius:18,width:"min(480px,92vw)",padding:24,color:"#102b55",whiteSpace:"normal"}}
      onCancel={e=>{if(busy)e.preventDefault()}}>
      <form key={current?.revision??"new"} onSubmit={e=>{e.preventDefault();void save(e.currentTarget)}}>
        <h2>{title} · 반별 인계</h2>
        <p>후임 선생님에게 선택한 반의 작업 링크와 해당 월 안내문 편집 권한을 줍니다. 원래 담임과 작성자, 기존 성적표는 유지됩니다.</p>
        <p>총평과 검토 요청은 시험 전체에 적용됩니다. 담당자 변경은 알림톡이나 슬랙을 보내지 않습니다.</p>
        {classes.map((c,i)=>{
          const prior=current?.assignments.find(a=>a.className===c);
          return <label key={c} style={{display:"grid",gap:6,marginBottom:14}}>{c}
            <select name={"staff"+i} disabled={busy} defaultValue={prior?.userId??""} style={{padding:10}}>
              <option value="">인계 없음</option>
              {prior&&!staff.some(u=>u.id===prior.userId)&&<option value={prior.userId} disabled>{prior.name} · 재지정 필요</option>}
              {staff.map(u=><option key={u.id} value={u.id}>{u.name} · {u.department || "직원"}{staff.some(v=>v.id!==u.id&&v.name===u.name)?" · "+u.id.slice(0,6):""}</option>)}
            </select>
          </label>
        })}
        {error&&<p role="alert" className="form-error">{error}</p>}
        <div className="toolbar">
          <button className="button secondary" type="button" disabled={busy} onClick={()=>{modal.current?.querySelector("form")?.reset();modal.current?.close()}}>취소</button>
          <button className="button primary" disabled={busy}>{busy?"저장 중…":"인계 설정 저장"}</button>
        </div>
      </form>
    </dialog>
  </div>;
}
