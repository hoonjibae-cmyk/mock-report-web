export const PLACEMENT_BATCH_MIN=10;
export type BatchCandidate={reportId:string;examId:string;eligible:boolean};
export function placementBatchGroups(rows:BatchCandidate[]){
 const groups=new Map<string,Set<string>>();
 for(const row of rows)if(row.eligible){const ids=groups.get(row.examId)??new Set<string>();ids.add(row.reportId);groups.set(row.examId,ids);}
 return [...groups.values()].flatMap(ids=>{const list=[...ids];const chunks:string[][]=[];for(let from=0;from<list.length;from+=1000){const chunk=list.slice(from,from+1000);if(chunk.length>=PLACEMENT_BATCH_MIN)chunks.push(chunk);}return chunks;});
}
