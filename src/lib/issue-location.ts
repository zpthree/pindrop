type IssueLocation={selector:string;x:number;y:number;feedbackNumber?:number};

export function issueLocationUrl(page:string,pin:IssueLocation,feedbackNumber?:number){
 const url=new URL(page);
 url.hash='fieldnotes-pin='+encodeURIComponent(JSON.stringify({selector:pin.selector,x:pin.x,y:pin.y,feedbackNumber}));
 return url.href;
}

export function readIssueLocation(hash:string):IssueLocation|null{
 const prefix='#fieldnotes-pin=';
 if(!hash.startsWith(prefix)||hash.length>15000)return null;
 try{
  const {selector,x,y,feedbackNumber}=JSON.parse(decodeURIComponent(hash.slice(prefix.length)));
  if(typeof selector!=='string'||!selector||selector.length>1000||typeof x!=='number'||x<0||x>1||typeof y!=='number'||y<0||y>1)return null;
  return Number.isSafeInteger(feedbackNumber)&&feedbackNumber>0?{selector,x,y,feedbackNumber}:{selector,x,y};
 }catch{return null;}
}
