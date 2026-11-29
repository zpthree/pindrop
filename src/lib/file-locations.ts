// Compare Windows drive paths using Windows casing rules without changing the
// saved URL, and normalize equivalent percent encoding one path segment at a time.
function fileParts(raw:string){
 const url=new URL(raw);
 if(url.protocol!=='file:')return null;
 const segments=url.pathname.split('/').map(segment=>decodeURIComponent(segment));
 if(segments.some(segment=>/[\\/\0]/.test(segment)))return null;
 const windows=/^[a-z]:$/i.test(segments[1]||'');
 return {host:url.hostname.toLowerCase(),segments:windows?segments.map(segment=>segment.toLowerCase()):segments,folder:url.pathname.endsWith('/')};
}
export function fileLocationAllowsPage(page:string,location:string):boolean{
 try{
  const target=fileParts(page),allowed=fileParts(location);
  if(!target||!allowed||target.host!==allowed.host)return false;
  const prefix=allowed.folder?allowed.segments.slice(0,-1):allowed.segments;
  if(!allowed.folder&&target.segments.length!==prefix.length)return false;
  return prefix.length<=target.segments.length&&prefix.every((segment,index)=>segment===target.segments[index]);
 }catch{return false;}
}
export function matchingFileProjects<T extends {_id:string;name:string;origins:string[]}>(page:string,projects:T[]){
 return projects.map(project=>({project,score:Math.max(-1,...project.origins.filter(location=>fileLocationAllowsPage(page,location)).map(location=>{const parts=fileParts(location)!;return parts.folder?parts.segments.length:1000000;}))})).filter(match=>match.score>=0).sort((a,b)=>b.score-a.score||a.project.name.localeCompare(b.project.name));
}
