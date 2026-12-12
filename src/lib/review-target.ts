// Convert absolute paths only when drafting a review. Keep URL validation on the server.
export function reviewTarget(value:string){
 const path=value.trim();
 if(!/^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(path))return path;
 const normalized=path.replaceAll('\\','/');
 const prefix=normalized.startsWith('//')?'file:':normalized.startsWith('/')?'file://':'file:///';
 return prefix+encodeURI(normalized).replaceAll('#','%23').replaceAll('?','%3F');
}
