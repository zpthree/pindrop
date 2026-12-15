// Credentials stay in trusted extension contexts; never sent to content scripts.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
type Settings={reportProjectId?:string;pairedProjectId?:string|null;portal?:string;token?:string;projectId?:string;environment?:string};
type Activation=Settings&{automatic?:boolean;page:string;visible?:boolean;pendingReport?:string;confirmFile?:boolean};
const canonical=(raw:string)=>{const u=new URL(raw);u.hash='';return u.href;};
const contextKey=(id:number)=>'activation:'+id;
async function settings():Promise<Settings>{return chrome.storage.local.get(['portal','token','projectId','environment']);}
const portal=new URL(import.meta.env.VITE_PORTAL_ORIGIN).origin;
const callbackPath='/auth/extension-callback';
type PendingSignIn={tabId:number;state:string;expires:number};
async function pendingSignIn():Promise<PendingSignIn|undefined>{
 const {pendingSignIn}=await chrome.storage.session.get('pendingSignIn') as {pendingSignIn?:PendingSignIn};
 return pendingSignIn;
}

// Storage reads and writes are asynchronous. Serialize competing tab events so
// a second onUpdated cannot consume a nonce that the first event already used.
let authQueue=Promise.resolve();
function authTransition<T>(work:()=>Promise<T>){
 const result=authQueue.then(work);
 authQueue=result.then(()=>{},()=>{});
 return result;
}
async function startSignIn(){
 if((await settings()).token)throw new Error('Sign out before signing in again.');
 const previous=await pendingSignIn();
 if(previous&&previous.expires>Date.now()){
  const tab=await chrome.tabs.get(previous.tabId).catch(()=>undefined);
  if(tab?.url&&new URL(tab.url).origin===portal&&['/login','/organizations',callbackPath].includes(new URL(tab.url).pathname)){
   await chrome.tabs.update(previous.tabId,{active:true});
   return {ok:true};
  }
 }
 const state=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
 const {id:tabId}=await chrome.tabs.create({url:'about:blank'});
 if(tabId===undefined)throw new Error('Could not open the sign-in tab.');
 try{
  await chrome.storage.session.set({pendingSignIn:{tabId,state,expires:Date.now()+15*60_000}});
  await chrome.tabs.update(tabId,{url:portal+callbackPath+'?state='+state});
 }catch(error){
  await chrome.storage.session.remove('pendingSignIn');
  await chrome.tabs.remove(tabId).catch(()=>{});
  throw error;
 }
 return {ok:true};
}
async function finishSignIn(tabId:number,url:URL){
 const pending=await pendingSignIn();
 if(!pending||pending.tabId!==tabId)return;
 if(pending.expires<=Date.now()){
  await chrome.storage.session.remove('pendingSignIn');
  await chrome.storage.session.set({extensionError:'Sign-in expired. Please start again.'});
  return;
 }
 if(url.search!=='?state='+pending.state)return;
 const fragment=new URLSearchParams(url.hash.slice(1));
 const token=fragment.get('token'),userId=fragment.get('user');
 if(fragment.size!==2||!token||!userId||!/^[A-Za-z0-9_-]{43}$/.test(token)||!/^[a-f0-9]{24}$/.test(userId))return;
 await chrome.storage.session.remove('pendingSignIn');
 await chrome.storage.session.remove('extensionError');
 await chrome.storage.local.set({portal,token,userId});
 await chrome.tabs.remove(tabId).catch(()=>{});
}
async function clearAuth(token:string|undefined){
 if((await settings()).token!==token)return;
 restoreAccount=undefined;
 const contexts=await chrome.storage.session.get(null);
 await chrome.storage.local.remove(['token','userId','portal','projectId','autoActivation','hideBubble','environment']);
 await chrome.storage.session.clear();
 for(const key of Object.keys(contexts)){
  if(key.startsWith('activation:'))void chrome.tabs.sendMessage(Number(key.slice(11)),{type:'dismiss'}).catch(()=>{});
 }
}
async function signOut(){
 const s=await settings();
 try{
  if(s.token)await api('auth/logout','POST',{},s);
 }catch{
  throw new Error('Signed out locally. Could not revoke the server token.');
 }finally{await clearAuth(s.token);}
 return {ok:true};
}
async function api(path:string,method='GET',body?:unknown,bound?:Settings){
 const s=bound||await settings();
 if(!s.token||s.portal!==portal)throw new Error('Sign in to pindrop to continue.');
 if(!await chrome.permissions.contains({origins:[hostPattern(portal)]}))throw new Error('Allow access to '+new URL(portal).hostname+' in Chrome’s site access settings, then try again.');
 let response:Response;
 try{
  response=await fetch(portal+'/api/'+path,{
   method,credentials:'omit',redirect:'error',
   headers:{'X-Fieldnote-Extension':chrome.runtime.getURL('').replace(/\/$/,''),Authorization:'Bearer '+s.token,...(body?{'Content-Type':'application/json'}:{})},
   body:body?JSON.stringify(body):undefined
  });
 }catch{throw new Error('Cannot reach '+portal+'. Check your connection and try again.');}
 if(response.status===401){
  // Sign-out already owns the queue and clears storage in its finally block.
  if(path==='auth/logout')return {ok:true};
  await authTransition(()=>clearAuth(s.token));
  throw new Error('Your pindrop session expired. Open extension settings and sign in again.');
 }
 if(response.headers.get('content-type')?.includes('text/html'))throw new Error('The server returned a web page instead of the pindrop API.');
 const data=await response.json();
 if(!response.ok)throw new Error(data.error||'Request failed');
 return data;
}
async function openViewer(context:Activation){
 await verifyPairing(context);
 const viewer=await chrome.tabs.create({url:'about:blank'});
 if(!viewer.id)throw new Error('Could not open file viewer.');
 await chrome.storage.session.set({['pdf:'+viewer.id]:context});
 await chrome.tabs.update(viewer.id,{url:chrome.runtime.getURL('pdf.html')});
 return {ok:true};
}
async function openLocalFile(tab:chrome.tabs.Tab){
 const {s,page}=await fileContext(canonical(tab.url!));
 const latest=await chrome.tabs.get(tab.id!);
 if(!latest.url||canonical(latest.url)!==page)throw new Error('The file changed. Reopen feedback.');
 return openViewer({...s,page});
}
async function fileContext(expectedPage?:string,requestedProject?:string){
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 if(!tab?.id||!tab.url?.startsWith('file:'))throw new Error('Open the local file you want to review.');
 const page=canonical(tab.url);
 if(expectedPage&&page!==expectedPage)throw new Error('The file changed. Reopen feedback for the current file.');
 const paired=await settings();
 const projects=await api('projects','GET',undefined,paired);
 const suggested=projects.find((item:any)=>item._id===paired.projectId)||projects[0];
 const project=requestedProject?projects.find((item:any)=>item._id===requestedProject):suggested;
 if(requestedProject&&!project)throw new Error('Choose a project you can access.');
 const s={...paired,pairedProjectId:paired.projectId??null,projectId:project?._id};
 await verifyPairing(s);
 return {tab,s,page,project,projects:projectChoices(projects)};
}
async function activeTab(){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id||!tab.url||!/^https?:/.test(tab.url))throw new Error('Open a website (HTTP or HTTPS)');return tab;}
async function fromPage(sender:chrome.runtime.MessageSender){if(!sender.tab?.id||sender.frameId!==0)throw new Error('Top-level tab required');const tab=await chrome.tabs.get(sender.tab.id);if(!tab.url||!/^https?:/.test(tab.url))throw new Error('Unsupported page');return tab;}
async function verifyPairing(s:Settings){
 const current=await settings();
 // Chrome drops undefined values from storage. A null home project keeps a
 // file-specific project distinct from a workspace sign-in after serialization.
 const home=s.pairedProjectId===undefined?s.projectId:s.pairedProjectId??undefined;
 if(!s.token||current.token!==s.token||current.portal!==s.portal||current.projectId!==home)throw new Error('Pairing changed; activate again');
}
async function activation(tab:chrome.tabs.Tab):Promise<Activation>{
 const key=contextKey(tab.id!);const s=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 if(!s||s.page!==canonical(tab.url!))throw new Error('Page changed or not activated; activate again');
 await verifyPairing(s);return s;
}
// Reserve capacity for interactive work within the shared 180 requests/minute.
// Allow 64 immediate requests, then replenish one per second. Charge every
// report batch, including concurrent startup and navigation requests.
let nextRestore=0;
async function restoreGet(path:string,s:Settings){
 const version=activationVersion;
 const now=Date.now();
 nextRestore=Math.max(now-63000,nextRestore);
 const delay=nextRestore-now;
 nextRestore+=1000;
 // Recheck session and preferences during longer waits so the MV3 worker
 // can cancel stale restores and stays active while work is queued.
 for(let remaining=delay;remaining>0;remaining-=20000){
  await new Promise(resolve=>setTimeout(resolve,Math.min(remaining,20000)));
  if(version!==activationVersion)throw new Error('Activation preferences changed.');
  if(remaining>20000)await verifyPairing(s);
 }
 if(version!==activationVersion)throw new Error('Activation preferences changed.');
 await verifyPairing(s);
 return api(path,'GET',undefined,s);
}
let restoreAccount:{token:string;expires:number;result:Promise<any[]>}|undefined;
function accountData(s:Settings,restore:boolean){
 if(!restore||!s.token)return Promise.all([api('projects','GET',undefined,s),api('me','GET',undefined,s)]);
 if(restoreAccount?.token===s.token&&restoreAccount.expires>Date.now())return restoreAccount.result;
 const result=Promise.all([restoreGet('projects',s),restoreGet('me',s)]);
 restoreAccount={token:s.token,expires:Date.now()+15000,result};
 result.catch(()=>{if(restoreAccount?.result===result)restoreAccount=undefined;});
 return result;
}
async function allReports(filter:Record<string,string>,s:Settings,restore=false){
 const reports:any[]=[];
 for(let offset=0;;offset+=200){
  const params=new URLSearchParams({...filter,offset:String(offset)});
  const batch=restore?await restoreGet('reports?'+params,s):await api('reports?'+params,'GET',undefined,s);
  reports.push(...batch);
  if(batch.length<200)return reports;
 }
}
function projectChoices(projects:{_id:string;name:string}[]){
 return projects.map(({_id,name})=>({_id,name}));
}
async function pageData(tab:chrome.tabs.Tab,s:Settings,restore=false){
 const [projects,account]=await accountData(s,restore);
 const origin=new URL(tab.url!).origin;
 const project=(s.reportProjectId&&projects.find((project:any)=>project._id===s.reportProjectId))||projects.find((project:any)=>project._id===s.projectId)||projects[0];
 if(!project&&account.user?.role!=='admin')throw new Error('Ask an admin to create a project before dropping pins.');
 const environment=s.environment||'production';
 // Keep paths and query strings out of automatic lookups. Only pass this page's pins to the tab.
 const page=canonical(tab.url!);
 const reports=project?(await allReports({origin,projectId:project._id},s,restore)).filter(report=>canonical(report.page)===page):[];
 return {theme:(await chrome.storage.local.get('theme')).theme||'system',page:tab.url!,reports,environment,projectId:project?._id||'',projectName:project?.name||'',projects:projectChoices(projects),canCreateProjects:account.user?.role==='admin'};
}
async function boundedScreenshot(png:string){
 const limit=2*1024*1024;
 // Base64 encodes the last one or two bytes with padding.
 const encoded=png.length-'data:image/png;base64,'.length;
 const padding=png.endsWith('==')?2:png.endsWith('=')?1:0;
 if(encoded*3/4-padding<=limit)return png;
 const bitmap=await createImageBitmap(await (await fetch(png)).blob());
 try{
  let scale=Math.min(.85,2048/Math.max(bitmap.width,bitmap.height));
  for(let attempt=0;attempt<8;attempt++,scale*=.75){
   const canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
   const ctx=canvas.getContext('2d');
   if(!ctx)break;
   ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
   const blob=await canvas.convertToBlob({type:'image/png'});
   if(blob.size<=limit){
    const bytes=new Uint8Array(await blob.arrayBuffer());
    let binary='';
    for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return 'data:image/png;base64,'+btoa(binary);
   }
  }
  throw new Error('Could not fit the screenshot within the 2 MB upload limit.');
 }finally{bitmap.close();}
}
async function capture(tab:chrome.tabs.Tab){
 let changed=false;
 const onActivated=(info:{tabId:number;windowId:number})=>{if(info.windowId===tab.windowId)changed=true;};
 const onFocusChanged=(windowId:number)=>{if(windowId!==tab.windowId)changed=true;};
 chrome.tabs.onActivated.addListener(onActivated);chrome.windows.onFocusChanged.addListener(onFocusChanged);
 try{
  const active=await activeTab();if(changed||active.id!==tab.id||active.windowId!==tab.windowId)throw new Error('Keep the reporting tab active during capture');
  let screenshot:string;
  try{screenshot=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'});}
  catch(error){if(/activeTab|permission|all_urls/i.test((error as Error).message))throw new Error('To capture a screenshot on an automatically activated site, click the pindrop extension icon or use your pinning keyboard shortcut, then try again.');throw error;}
  const current=await chrome.tabs.get(tab.id!);const after=await activeTab();
  if(changed||after.id!==tab.id||after.windowId!==tab.windowId||current.url!==tab.url)throw new Error('Tab or page changed during capture; try again');
  return screenshot;
 }finally{chrome.tabs.onActivated.removeListener(onActivated);chrome.windows.onFocusChanged.removeListener(onFocusChanged);}
}
async function capturePin(tab:chrome.tabs.Tab,pin:unknown,{viewport,screenshotPin,id}:{viewport:unknown;screenshotPin:unknown;id?:string}){
 const checkGeometry=async()=>{
  const stable=await chrome.tabs.sendMessage(tab.id!,{type:'check-capture',id,pin,viewport,screenshotPin},{frameId:0});
  if(!stable)throw new Error('The page moved. Keep it still and try again.');
 };
 await checkGeometry();
 const raw=await capture(tab);
 await checkGeometry();
 return {screenshot:await boundedScreenshot(raw),viewport,screenshotPin};
}
type AutoActivation={enabled:boolean;portal:string;projectId?:string;origins:string[];allSites?:boolean};
async function automaticallyActive(s:Settings,origin:string){
 const {autoActivation,hideBubble}=await chrome.storage.local.get(['autoActivation','hideBubble']) as {autoActivation?:AutoActivation;hideBubble?:boolean};
 if(hideBubble)return false;
 return !!s.token&&!!autoActivation?.enabled&&autoActivation.portal===s.portal&&autoActivation.projectId===s.projectId&&(autoActivation.allSites===true||autoActivation.origins.includes(origin))&&await chrome.permissions.contains({origins:[hostPattern(origin)]});
}
const websitePatterns=['http://*/*','https://*/*'];
function hostPattern(origin:string){const url=new URL(origin);return url.protocol+'//'+url.hostname+'/*';}
async function restoreOpenTabs(){
 for(const tab of await chrome.tabs.query({})){
  if(!tab.id||!tab.url||!/^https?:/.test(tab.url))continue;
  try{await activatePins(tab,undefined,true);}catch{/* Retry on the next navigation or pin shortcut. */}
 }
}
chrome.runtime.onStartup.addListener(async()=>{await restoreOpenTabs();});
let activationVersion=0;
const opening=new Map<number,number>();
const manualOpening=new Map<number,Promise<void>>();
async function activatePins(tab:chrome.tabs.Tab,environment?:string,restore=false){
 const id=tab.id;
 if(!id)return performActivation(tab,environment,restore);
 const pending=manualOpening.get(id);
 if(pending)return restore?undefined:pending;
 if(restore)return performActivation(tab,environment,true);
 const activation=performActivation(tab,environment,false);
 manualOpening.set(id,activation);
 try{await activation;}
 finally{manualOpening.delete(id);}
}
async function performActivation(tab:chrome.tabs.Tab,environment?:string,restore=false) {
 if(!tab.id||!tab.url||!/^https?:/.test(tab.url))throw new Error('Open a website (HTTP or HTTPS)');
 if(tab.url.startsWith(portal+callbackPath))return;
 const version=activationVersion;
 const current=await settings();const key=contextKey(tab.id);
 const stored=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 const samePair=stored?.token===current.token&&stored?.portal===current.portal&&stored?.projectId===current.projectId;
 const {hideBubble}=await chrome.storage.local.get('hideBubble');
 if(restore&&hideBubble&&!stored?.pendingReport){
  if(stored){await chrome.tabs.sendMessage(tab.id,{type:'dismiss'}).catch(()=>{});await chrome.storage.session.remove(key);}
  return;
 }
 const restoring=!!stored&&samePair&&new URL(stored.page).origin===new URL(tab.url).origin;
 const automatic=restore&&(!restoring||stored?.automatic!==false);
 if(automatic&&(!await automaticallyActive(current,new URL(tab.url).origin)||version!==activationVersion))return;
 const generation=(opening.get(tab.id)||0)+1;opening.set(tab.id,generation);
 const s:Activation={...current,automatic,environment:environment||(samePair?stored?.environment:undefined)||current.environment||'production',page:canonical(tab.url),visible:samePair?stored?.visible!==false:true,pendingReport:samePair?stored?.pendingReport:undefined};
 if(samePair&&stored&&new URL(stored.page).origin===new URL(tab.url).origin)s.reportProjectId=stored.reportProjectId;
 const data=await pageData(tab,s,restore);s.reportProjectId=data.projectId;await verifyPairing(s);
 const latestTab=await chrome.tabs.get(tab.id);if(opening.get(tab.id)!==generation||!latestTab.url||canonical(latestTab.url)!==s.page)return;
 const latest=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 if(restore&&restoring&&latest){s.visible=latest.visible;s.pendingReport=latest.pendingReport;}
 await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
 if(automatic&&version!==activationVersion)return;
 await chrome.storage.session.set({[key]:s});
 if(automatic&&version!==activationVersion){await chrome.storage.session.remove(key);return;}
 try{await chrome.tabs.sendMessage(tab.id,{type:'show',...data,pinsVisible:s.visible!==false,focusReport:s.pendingReport});}
 catch(error){await chrome.storage.session.remove(key);throw error;}
 if(s.pendingReport){delete s.pendingReport;await chrome.storage.session.set({[key]:s});}
}
// The toolbar is local to the current document, independent of sign-in and pins.
chrome.action.onClicked.addListener(async tab=>{
 if(!tab.id)return;
 const tabId=tab.id;
 if(tab.url?.startsWith('file:')){
  try{await openLocalFile(tab);}
  catch(error){
   await chrome.storage.session.set({extensionError:(error as Error).message});
   await chrome.runtime.openOptionsPage();
  }
  return;
 }
 if(tab.url===chrome.runtime.getURL('pdf.html'))return;
 try{
  await chrome.scripting.executeScript({target:{tabId},files:['content.js']});
  await chrome.tabs.sendMessage(tabId,{type:'toggle-toolbar'},{frameId:0});
 }catch{
  // Chrome restricts script injection on internal pages and the Web Store.
  await chrome.action.setTitle({tabId,title:'pindrop is unavailable on this page'}).catch(()=>{});
 }
});
chrome.commands.onCommand.addListener(async(command)=>{
 if(command!=='set-pin')return;
 try{
  const tab=await activeTab();
  // The shortcut itself grants activeTab. Leave an existing draft in place for retry.
  if(await chrome.tabs.sendMessage(tab.id!,{type:'resume-draft'},{frameId:0}).catch(()=>false))return;
  await activatePins(tab);await chrome.tabs.sendMessage(tab.id!,{type:'begin-pin'});
 }
 catch(error){await chrome.storage.session.set({extensionError:(error as Error).message});await chrome.runtime.openOptionsPage();}
});
chrome.tabs.onUpdated.addListener(async(id,change,tab)=>{
 if(change.url){
  const url=new URL(change.url);
  if(url.origin===portal&&url.pathname===callbackPath){
   if(url.hash)await authTransition(()=>finishSignIn(id,url));
   return;
  }
 }
 if(tab.url?.startsWith(portal+callbackPath))return;
 if(change.status!=='complete'&&!(change.url&&tab.status!=='loading'))return;
 if(!tab.url||!/^https?:/.test(tab.url))return;
 if(change.status!=='complete'){const stored=(await chrome.storage.session.get(contextKey(id)))[contextKey(id)] as Activation|undefined;if(stored?.page===canonical(tab.url))return;}
 try{await activatePins({...tab,id},undefined,true);}catch{/* A background navigation must not replace a sign-in error. */}
});
chrome.tabs.onRemoved.addListener(id=>{
 opening.delete(id);
 void chrome.storage.session.remove([contextKey(id),'pdf:'+id]);
 void authTransition(async()=>{
  if((await pendingSignIn())?.tabId===id)await chrome.storage.session.remove('pendingSignIn');
 });
});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 (async()=>{
  if(message.type?.startsWith('pdf-')&&message.type!=='pdf-open'){
   if(sender.id!==chrome.runtime.id||!sender.tab?.id||sender.url!==chrome.runtime.getURL('pdf.html'))throw new Error('PDF viewer required');
   const s=(await chrome.storage.session.get('pdf:'+sender.tab.id))['pdf:'+sender.tab.id] as Activation|undefined;
   if(!s)throw new Error('Reopen Review PDF from the file tab.');
   await verifyPairing(s);
   if(message.type==='pdf-mentions'){
    // The authenticated search already checks the report and project in
    // this organization. Bind its response to the viewer's exact file.
    if(!s.projectId||message.projectId&&message.projectId!==s.projectId)throw new Error('Choose a project you can access.');
    const result=await api('reports/'+encodeURIComponent(message.id)+'/mentions','POST',{query:message.query,after:message.after},s);
    if(result.report.page!==s.page||result.report.projectId!==s.projectId)throw new Error('Feedback belongs to another file.');
    return result;
   }
   const projects=await api('projects','GET',undefined,s);
   if(message.type==='pdf-create-project'){
    const account=await api('me','GET',undefined,s);
    if(account.user?.role!=='admin')throw new Error('Only admins can create projects.');
    return api('projects','POST',{name:message.name},s);
   }
   if(message.type==='pdf-context'){
    const account=await api('me','GET',undefined,s);
    const projectId=message.projectId||s.projectId;
    const project=projects.find((item:any)=>item._id===projectId);
    if(projectId&&!project)throw new Error('Choose a project you can access.');
    const reports=project
     ?await allReports({page:s.page,projectId:project._id},s):[];
    if(projectId!==s.projectId){
     await verifyPairing(s);
     s.projectId=projectId;delete s.pendingReport;
     await chrome.storage.session.set({['pdf:'+sender.tab.id]:s});
    }
    return {page:s.page,projectId:projectId||'',projectName:project?.name||'',projects:projectChoices(projects),
     canCreateProjects:account.user?.role==='admin',reports,pendingReport:s.pendingReport,confirmFile:s.confirmFile,profileBase:portal+'/users/'};
   }
   if(!projects.some((item:any)=>item._id===s.projectId)||message.projectId&&message.projectId!==s.projectId)
    throw new Error('Choose a project you can access.');
   if(message.type==='pdf-note'){
    return api('reports','POST',{projectId:s.projectId,page:s.page,environment:s.environment||'production',title:message.title,description:message.description},s);
   }
   if(message.type==='pdf-create'){
    if(!message.pdfPin||!message.screenshot)throw new Error('Place a pin on the PDF first.');
    const {x,y,width,height}=message.pdfPin;
    return api('reports','POST',{projectId:s.projectId,page:s.page,environment:s.environment||'production',title:message.title,description:message.description,pdfPin:message.pdfPin,screenshot:message.screenshot,screenshotPin:{x,y,width,height}},s);
   }
   if(message.type==='pdf-detail'||message.type==='pdf-comment'||message.type==='pdf-update-screenshot'){
    const path='reports/'+encodeURIComponent(message.id);
    const detail=await api(path,'GET',undefined,s);
    if(detail.report.page!==s.page||detail.report.projectId!==s.projectId)throw new Error('Feedback belongs to another file.');
    if(message.type==='pdf-update-screenshot'){
     const pin=detail.report.pdfPin;
     if(!pin||pin.pageNumber!==message.pageNumber||!message.documentId)throw new Error('Open the pinned PDF page first.');
     // The old coordinates only apply to the exact version that was pinned.
     const {x,y,width,height}=pin;
     const screenshotPin=pin.documentId===message.documentId?{x,y,width,height}:undefined;
     return api(path+'/screenshot','POST',{screenshot:message.screenshot,screenshotPin},s);
    }
    return message.type==='pdf-comment'?api(path+'/comments','POST',{body:message.body},s):detail;
   }
   throw new Error('Unknown PDF request');
  }
  if(message.type==='open-settings'&&sender.id===chrome.runtime.id&&sender.tab?.id&&sender.frameId===0){
   await chrome.runtime.openOptionsPage();return {ok:true};
  }
  const trusted=sender.id===chrome.runtime.id&&(!sender.tab||sender.url===chrome.runtime.getURL('settings.html'));
  if(trusted&&message.type==='sign-in')return authTransition(startSignIn);
  if(trusted&&message.type==='sign-out')return authTransition(signOut);
  if(trusted&&message.type==='profile')return api('me');
  if(trusted&&message.type==='save-profile')return api('me','PATCH',{firstName:message.firstName,lastName:message.lastName,username:message.username});
  if(trusted&&message.type==='save-theme'){
   if(!['system','light','dark'].includes(message.theme))throw new Error('Invalid theme');
   await chrome.storage.local.set({theme:message.theme});
   for(const tab of await chrome.tabs.query({})){
    if(tab.id)await chrome.tabs.sendMessage(tab.id,{type:'theme',theme:message.theme}).catch(()=>{});
   }
   return {ok:true};
  }
  if(trusted&&message.type==='preferences'){
   const s=await settings();
   const projects=s.token?await api('projects','GET',undefined,s):[];
   const project=s.projectId?projects.find((p:any)=>p._id===s.projectId):projects[0];
   const {autoActivation,hideBubble}=await chrome.storage.local.get(['autoActivation','hideBubble']) as {autoActivation?:AutoActivation;hideBubble?:boolean};
   const origins:string[]=project?websitePatterns:[];
   const activeByDefault=!!autoActivation?.enabled&&autoActivation.portal===s.portal&&autoActivation.projectId===s.projectId;
   const patterns=origins;
   return {paired:!!s.token,projectName:project?.name,origins,patterns,activeByDefault:activeByDefault&&!hideBubble,permissionGranted:patterns.length>0&&await chrome.permissions.contains({origins:patterns})};
  }
  if(trusted&&message.type==='save-preferences'){
   if(message.activeByDefault!==true){
    await chrome.storage.local.remove(['autoActivation','hideBubble']);
    activationVersion++;
    for(const [key,value] of Object.entries(await chrome.storage.session.get(null))){
     if(!key.startsWith('activation:')||(value as Activation).automatic===false)continue;
     await chrome.storage.session.remove(key);
     await chrome.tabs.sendMessage(Number(key.slice('activation:'.length)),{type:'dismiss'}).catch(()=>{});
    }
    return {ok:true};
   }
   const s=await settings();const projects=await api('projects','GET',undefined,s);
   const project=s.projectId?projects.find((p:any)=>p._id===s.projectId):projects[0];
   if(!project)throw new Error('Your paired project is no longer accessible. Sign in again.');
   if(!await chrome.permissions.contains({origins:websitePatterns}))throw new Error('Allow access to all websites to enable automatic activation.');
   await verifyPairing(s);
   await chrome.storage.local.set({hideBubble:false,autoActivation:{enabled:true,portal:s.portal,projectId:s.projectId,origins:[],allSites:true}});
   await restoreOpenTabs();return {ok:true};
  }
  // Keep the older popup message contract for installed clients and their saved hideBubble preference.
  if(trusted){
   if(message.type==='pdf-open'){
    const {s,page,project}=await fileContext(message.expectedPage,message.projectId);
    if(!project)throw new Error('Choose a project for this PDF.');
    return openViewer({...s,page});
   }
   if(message.type==='file-feedback'||message.type==='file-create'){
    const {s,page,project,projects,tab}=await fileContext(message.expectedPage,message.projectId);
    if(message.type==='file-create'){
     if(!project)throw new Error('Choose a project for this file.');
     if(typeof message.expectedPage!=='string'||message.expectedPage!==page)throw new Error('Reopen feedback for this file.');
     const latest=await chrome.tabs.get(tab.id!);if(!latest.url||canonical(latest.url)!==page)throw new Error('The file changed. Reopen feedback.');
     await verifyPairing(s);
     return api('reports','POST',{projectId:s.projectId,page,environment:s.environment||'production',title:message.title,description:message.description},s);
    }
    return {page,projects,projectId:project?._id||'',projectName:project?.name||'',reports:project?await allReports({page,projectId:project._id},s):[]};
   }
   if(message.type==='settings'){
    const s=await settings();let current:Activation|undefined;
    const [selectedTab]=await chrome.tabs.query({active:true,currentWindow:true});const filePage=selectedTab?.url?.startsWith('file:')?canonical(selectedTab.url):'';
    try{const tab=await activeTab();const stored=(await chrome.storage.session.get(contextKey(tab.id!)))[contextKey(tab.id!)] as Activation|undefined;
     if(stored&&new URL(stored.page).origin===new URL(tab.url!).origin){await verifyPairing(stored);current=stored;}
    }catch{}
    return {filePage,environment:current?.environment||s.environment,paired:!!s.token,activated:!!current,visible:!!current?.visible,error:(await chrome.storage.session.get('extensionError')).extensionError||''};
   }
   if(message.type==='toggle'){
    const tab=await activeTab();const key=contextKey(tab.id!);const stored=(await chrome.storage.session.get(key))[key] as Activation|undefined;
    if(!stored||new URL(stored.page).origin!==new URL(tab.url!).origin)throw new Error('Activate on this site first');
    await verifyPairing(stored);
    const s:Activation={...stored,page:canonical(tab.url!),visible:!!message.visible};
    if(s.visible){
     const data=await pageData(tab,s);await verifyPairing(s);
     await chrome.scripting.executeScript({target:{tabId:tab.id!},files:['content.js']});
     await chrome.tabs.sendMessage(tab.id!,{type:'show',...data,pinsVisible:true});
    }else{await chrome.tabs.sendMessage(tab.id!,{type:'hide'}).catch(()=>{});}
    await chrome.storage.session.set({[key]:s});return {ok:true,visible:s.visible};
   }
   if(message.type==='activate'){
    const environment=String(message.environment||'production').slice(0,80);await chrome.storage.local.set({environment});
    await activatePins(await activeTab(),environment);return {ok:true};
   }
  }
  const tab=await fromPage(sender);
  if(message.type==='prepare-pins'){
   if(sender.id!==chrome.runtime.id||canonical(tab.url!)!==message.page)throw new Error('The page changed. Try again.');
   if(!(await settings()).token)throw new Error('Sign in through Settings to use pins.');
   await activatePins(tab);
   return {ok:true};
  }
  const s=await activation(tab);
  if(message.type==='visibility'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,visible:message.visible===true}});return {ok:true};}
  if(message.type==='hide'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,visible:false}});return {ok:true};}
  if(message.type==='refresh'){
   const data=await pageData(tab,s);
   const latest=await activation(await chrome.tabs.get(tab.id!));
   if(latest.token!==s.token||latest.page!==s.page||latest.reportProjectId!==s.reportProjectId)throw new Error('Page or project changed. Try again.');
   return data;
  }
  if(message.type==='view-project'){
   const data=await pageData(tab,{...s,reportProjectId:message.projectId});
   if(!message.projectId||data.projectId!==message.projectId)throw new Error('Choose a project you can access');
   if(message.reportId&&!data.reports.some(report=>report._id===message.reportId&&report.projectId===data.projectId))
    throw new Error('Linked feedback is unavailable on this page.');
   const latest=await activation(await chrome.tabs.get(tab.id!));
   if(latest.page!==s.page||latest.token!==s.token)throw new Error('Page changed. Try again.');
   await chrome.storage.session.set({[contextKey(tab.id!)]:{...latest,reportProjectId:data.projectId,visible:true,automatic:false}});
   return data;
  }
  if(message.type==='create-project'){
   if(canonical(message.expectedPage)!==canonical(tab.url!))throw new Error('Page changed; reopen feedback before creating a project');
   await verifyPairing(s);
   return api('projects','POST',{name:message.name},s);
  }
  if(message.type==='create'){
   const projects=await api('projects','GET',undefined,s);
   const projectId=message.projectId??s.reportProjectId??s.projectId??projects[0]?._id;
   if(!projects.some((project:any)=>project._id===projectId))throw new Error('Choose a project you can access');
   if(canonical(message.expectedPage)!==canonical(tab.url!))throw new Error('Page changed after pin selection; activate again');
   const shot=await capturePin(tab,message.pin,message);
   await verifyPairing(s);
   const report=await api('reports','POST',{projectId,page:tab.url,environment:s.environment||'production',title:message.title,description:message.description,pin:message.pin,...shot},s);
   const latest=(await chrome.storage.session.get(contextKey(tab.id!)))[contextKey(tab.id!)] as Activation|undefined;
   if(latest?.page===s.page&&latest.token===s.token)await chrome.storage.session.set({[contextKey(tab.id!)]:{...latest,reportProjectId:projectId}});
   return report;
  }
  if(['detail','comment','status','navigate','mentions','update-screenshot'].includes(message.type)){
   // activation() already verified this tab and its current pairing.
   const path='reports/'+encodeURIComponent(message.id);
   const detail=message.type==='mentions'?await api(path+'/mentions','POST',{query:message.query,after:message.after},s):await api(path,'GET',undefined,s);
   if(new URL(detail.report.page).origin!==new URL(tab.url!).origin)throw new Error('Feedback is not on this website');
   if(message.type==='update-screenshot'){
    const {report}=detail;
    if(!report.pin||report.projectId!==s.reportProjectId||canonical(report.page)!==s.page)throw new Error('Open a pin on the current page and project first.');
    const shot=await capturePin(tab,report.pin,message);
    const latest=await activation(await chrome.tabs.get(tab.id!));
    if(latest.token!==s.token||latest.page!==s.page||latest.reportProjectId!==s.reportProjectId)throw new Error('Page or project changed. Try again.');
    return api(path+'/screenshot','POST',shot,s);
   }
   if(message.type==='navigate'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,pendingReport:message.id}});await chrome.tabs.update(tab.id!,{url:detail.report.page});return {ok:true};}
   if(message.type==='mentions'&&detail.report.projectId!==(s.reportProjectId||s.projectId))throw new Error('Feedback belongs to another project.');
   if(message.type==='detail'||message.type==='mentions')return detail;
   if(message.type==='comment')return api('reports/'+encodeURIComponent(message.id)+'/comments','POST',{body:message.body},s);
   return api('reports/'+encodeURIComponent(message.id),'PATCH',{status:message.status},s);
  }
  throw new Error('Unknown extension request');
 })().then(respond).catch(error=>respond({error:error.message}));return true;
});

// Only the paired portal may request a viewer; resolve file and project from the API.
chrome.runtime.onMessageExternal.addListener((message,sender,respond)=>{
 (async()=>{
  const paired=await settings();
  if(!paired.portal||!sender.url||sender.frameId!==0||new URL(sender.url).origin!==new URL(paired.portal).origin)throw new Error('Open feedback from your paired pindrop portal.');
  if(message.type!=='open-pdf-feedback'||typeof message.id!=='string'||!/^[a-f0-9]{24}$/i.test(message.id))throw new Error('Invalid PDF feedback request.');
  await verifyPairing(paired);
  const {report}=await api('reports/'+message.id,'GET',undefined,paired);
  if(!report||!report.page?.startsWith('file:')||!new URL(report.page).pathname.toLowerCase().endsWith('.pdf'))throw new Error('This feedback is not on a local PDF.');
  const projects=await api('projects','GET',undefined,paired);
  const project=projects.find((item:any)=>item._id===report.projectId);
  if(!project)throw new Error('This project is no longer accessible.');
  // A portal link can refer to someone else's local path. Ask before reading an unfamiliar file.
  const s={...paired,pairedProjectId:paired.projectId??null,projectId:project._id,page:report.page,pendingReport:report._id,confirmFile:true};
  return openViewer(s);
 })().then(respond).catch(error=>respond({error:error.message}));
 return true;
});
