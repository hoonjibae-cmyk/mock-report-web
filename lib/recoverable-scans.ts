type Stored = {name:string; updated_at?:string|null; metadata?:{size?:number}|null};
type Saved = {contentHash:string|null;scanPath:string|null};

export function pendingPdfs(id:string, objects:Stored[], saved:Saved[], now=Date.now()){
 const seen=new Set(saved.flatMap(row=>[row.contentHash?.slice(0,10),row.scanPath?.split('/').pop()?.slice(0,10)]));
 const files:string[]=[];
 for(const file of objects){
  const match=/^([0-9a-f]{10})_[a-z0-9_.-]+\.pdf$/i.exec(file.name);
  const age=now-Date.parse(file.updated_at??'');
  const size=Number(file.metadata?.size);
  if(!id||!match||seen.has(match[1])||!(age>=60000&&age<=86400000)||!(size>0&&size<=60*1024*1024))continue;
  seen.add(match[1]);
  files.push(file.name);
 }
 return files;
}
