export type PlacementLevelGuide={gradeLabel:string;termLabel:string;levels:Array<{id:string;name:string;assigned:boolean}>};
export type PlacementLevelState={gradePolicy?:{cutoff?:string}|null;levels?:Array<{id:string;name:string;grade:string;order:number;archived?:boolean}>;classes:Array<{id:string;grade?:string;levelId?:string;archived?:boolean}>};

/** Use the placement grade and configured rank, never the exam grade or selected schedule. */
export function placementLevelGuide(title:string,state:PlacementLevelState,classId:string):PlacementLevelGuide|null{
 const assigned=state.classes.find(c=>c.id===classId&&!c.archived);
 if(!assigned?.grade||!assigned.levelId)return null;
 const grade=assigned.grade,gradeLabel=`${state.gradePolicy?'예비':''}${grade}`;
 const levels=(state.levels??[]).filter(l=>!l.archived&&l.grade===grade).sort((a,b)=>a.order-b.order||a.id.localeCompare(b.id));
 if(!levels.some(l=>l.id===assigned.levelId))return null;
 return {gradeLabel,termLabel:title.trim().replace(/^\d{4}\s*년?\s*/,''),levels:levels.map(l=>{
  const name=l.name.trim().replace(/^예비\s*/,''),suffix=name.startsWith(grade)?name.slice(grade.length).trim():null;
  return {id:l.id,name:suffix?`${gradeLabel} ${suffix}`:name,assigned:l.id===assigned.levelId};
 })};
}
