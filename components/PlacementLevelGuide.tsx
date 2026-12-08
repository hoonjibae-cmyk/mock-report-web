import type {PlacementLevelGuide as Guide} from '@/lib/placement-level-guide';

export default function PlacementLevelGuide({guide}:{guide:Guide}){
 return <section className="placement-level-guide" aria-label="학년별 레벨 구성">
  <div className="placement-level-heading"><h2>{guide.gradeLabel} {guide.termLabel} 레벨 구성</h2><span>상위 → 하위</span></div>
  <p>{guide.gradeLabel} {guide.termLabel}는 아래의 레벨로 구성되어 있습니다.</p>
  <ol className="placement-level-track">
   {guide.levels.map((level,index)=><li key={level.id} className={level.assigned?'is-assigned':undefined}>
    {index>0&&<span className="placement-level-arrow" aria-hidden="true">›</span>}
    <div className="placement-level-step"><span className="placement-level-rank">{index+1}</span><strong>{level.name}</strong>{level.assigned&&<span className="placement-level-assigned">배정 레벨</span>}</div>
   </li>)}
  </ol>
 </section>;
}
