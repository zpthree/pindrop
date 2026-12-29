import type {PinPosition} from './pin-selection';
type IssueLocation=PinPosition & {selector:string;signature?:string;feedbackNumber?:number;projectId?:string;reportId?:string;email?:string};

function cleanEmailHint(value:unknown):string|undefined{
 if(typeof value!=='string')return undefined;
 const trimmed=value.trim().toLowerCase();
 return trimmed&&trimmed.length<=254&&/^[^\s@<> ,;:]+@[^\s@<> ,;:]+\.[^\s@<> ,;:]+$/.test(trimmed)?trimmed:undefined;
}

export function widgetIssuePage(page:string,parentOrigin:string){
 let url:URL|undefined;
 try{url=new URL(page);}catch{ /* Invalid pages have no navigable link. */ }
 if(!url||!['http:','https:'].includes(url.protocol))return {href:undefined,label:page,target:'_blank'};
 const sameOrigin=url.origin===parentOrigin;
 return {href:url.href,label:sameOrigin?url.pathname:page,target:sameOrigin?'_top':'_blank'};
}

export function issueLocationUrl(page:string,pin:IssueLocation,feedbackNumber?:number,identity?:{projectId:string;reportId:string;email?:string}){
 const url=new URL(page);
 if(!['http:','https:'].includes(url.protocol))return '#';
 const email=cleanEmailHint(identity?.email);
 const payload:Record<string,unknown>={selector:pin.selector,signature:pin.signature,x:pin.x,y:pin.y,width:pin.width,height:pin.height,scrollContent:pin.scrollContent,feedbackNumber};
 if(identity){payload.projectId=identity.projectId;payload.reportId=identity.reportId;}
 if(email)payload.email=email;
 url.hash='fieldnotes-pin='+encodeURIComponent(JSON.stringify(payload));
 return url.href;
}

export function readIssueLocation(hash:string):IssueLocation|null{
 const prefix='#fieldnotes-pin=';
 if(!hash.startsWith(prefix)||hash.length>15000)return null;
 try{
  const {selector,signature,x,y,width,height,scrollContent,feedbackNumber,projectId,reportId,email}=JSON.parse(decodeURIComponent(hash.slice(prefix.length)));
  if(typeof selector!=='string'||!selector||selector.length>1000||typeof x!=='number'||x<0||x>1||typeof y!=='number'||y<0||y>1)return null;
  const result:IssueLocation={selector,x,y};
  if(projectId!==undefined||reportId!==undefined){
   if(typeof reportId!=='string'||typeof projectId!=='string'||!(/^[a-f0-9]{24}$/).test(projectId)||!(/^[a-f0-9]{24}$/).test(reportId))return null;
   Object.assign(result,{projectId,reportId});
  }
  if(signature!==undefined){
   if(typeof signature!=='string'||!signature||signature.length>150)return null;
   result.signature=signature;
  }
  if(typeof email==='string'){
   const trimmed=email.trim().toLowerCase();
   if(trimmed&&trimmed.length<=254&&/^[^\s@<> ,;:]+@[^\s@<> ,;:]+\.[^\s@<> ,;:]+$/.test(trimmed))result.email=trimmed;
  }
  if(Number.isSafeInteger(feedbackNumber)&&feedbackNumber>0)result.feedbackNumber=feedbackNumber;
  if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&x+width<=1&&y+height<=1)Object.assign(result,{width,height});
  if(result.width&&scrollContent===true)result.scrollContent=true;
  return result;
 }catch{return null;}
}
