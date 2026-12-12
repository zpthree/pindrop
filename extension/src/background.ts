import {fileLocationAllowsPage,matchingFileProjects} from '../../src/lib/file-locations';
// Credentials stay in trusted extension contexts; never sent to content scripts.
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
chrome.storage.session.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'});
type Settings={reportProjectId?:string;pairedProjectId?:string;portal?:string;token?:string;projectId?:string;environment?:string};
type Activation=Settings&{page:string;visible?:boolean;panelOpen?:boolean;temporary?:boolean;pendingReport?:string};
const canonical=(raw:string)=>{const u=new URL(raw);u.hash='';return u.href;};
const contextKey=(id:number)=>'activation:'+id;
async function settings():Promise<Settings>{return chrome.storage.local.get(['portal','token','projectId','environment']);}
// Proxy session cookies let private hosting authenticate the browser. The API
// still requires the extension's pairing code or scoped device bearer token.
async function portalFetch(url:string,options:RequestInit) {
 let response:Response;
 try {response=await fetch(url,{...options,credentials:'include',redirect:'error'});}
 catch {throw new Error(`Cannot reach ${new URL(url).origin}. Open the portal in this Chrome profile and sign in to its hosting service, then retry. Check the Portal URL and allowed extension ID if it still fails.`);}
 if(response.headers.get('content-type')?.includes('text/html'))throw new Error('The portal returned a sign-in page instead of the API. Open the portal in this Chrome profile, sign in to its hosting service, then retry.');
 return response;
}
async function api(path:string,method='GET',body?:unknown,bound?:Settings){
 const s=bound||await settings();if(!s.portal||!s.token)throw new Error('Sign in to pindrop with the email code from your invitation link.');
 const response=await portalFetch(s.portal+'/api/'+path,{method,headers:{'X-Fieldnote-Extension':chrome.runtime.getURL('').replace(/\/$/,''),Authorization:'Bearer '+s.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 if(!response.ok){if(response.status===401&&(await settings()).token===s.token){await chrome.storage.local.remove(['token','projectId']);await chrome.storage.session.clear();await chrome.action.setPopup({popup:'popup.html'});throw new Error('Your pindrop sign-in is no longer valid. Click the extension icon and sign in with a new email code from your invitation link.');}const error=await response.json();throw new Error(error.error||'Request failed');}return response.json();
}
async function fileContext(expectedPage?:string,requestedProject?:string){
 const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
 if(!tab?.id||!tab.url?.startsWith('file:'))throw new Error('Open the local file you want to review.');
 const page=canonical(tab.url);
 if(expectedPage&&page!==expectedPage)throw new Error('The file changed. Reopen feedback for the current file.');
 const paired=await settings();
 const projects=await api('projects','GET',undefined,paired);
 const matches=matchingFileProjects(page,projects);
 if(!matches.length)throw new Error('This file does not match the allowed locations of any project you can access.');
 const project=requestedProject?matches.find(match=>match.project._id===requestedProject)?.project:matches.length===1||matches[0].score>matches[1].score?matches[0].project:undefined;
 if(requestedProject&&!project)throw new Error('This file is not allowed for the selected project.');
 const s={...paired,pairedProjectId:paired.projectId,projectId:project?._id};
 await verifyPairing(s);
 return {tab,s,page,project,projects:matches.map(match=>({_id:match.project._id,name:match.project.name}))};
}
async function activeTab(){const [tab]=await chrome.tabs.query({active:true,currentWindow:true});if(!tab?.id||!tab.url||!/^https?:/.test(tab.url))throw new Error('Open a website (HTTP or HTTPS)');return tab;}
async function fromPage(sender:chrome.runtime.MessageSender){if(!sender.tab?.id||sender.frameId!==0)throw new Error('Top-level tab required');const tab=await chrome.tabs.get(sender.tab.id);if(!tab.url||!/^https?:/.test(tab.url))throw new Error('Unsupported page');return tab;}
async function verifyPairing(s:Settings){const current=await settings();if(!s.token||current.token!==s.token||current.portal!==s.portal||current.projectId!==(s.pairedProjectId||s.projectId))throw new Error('Pairing changed; activate again');}
async function activation(tab:chrome.tabs.Tab):Promise<Activation>{
 const key=contextKey(tab.id!);const s=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 if(!s||s.page!==canonical(tab.url!))throw new Error('Page changed or not activated; activate again');
 await verifyPairing(s);return s;
}
async function allReports(filter:Record<string,string>,s:Settings){
 const reports:any[]=[];
 for(let offset=0;;offset+=200){
  const params=new URLSearchParams({...filter,offset:String(offset)});
  const batch=await api('reports?'+params,'GET',undefined,s);
  reports.push(...batch);
  if(batch.length<200)return reports;
 }
}
async function pageData(tab:chrome.tabs.Tab,s:Settings){
 const [projects,account]=await Promise.all([api('projects','GET',undefined,s),api('me','GET',undefined,s)]);
 const origin=new URL(tab.url!).origin;
 const matches=projects.filter((project:any)=>project.origins.includes(origin));
 const project=(s.reportProjectId&&projects.find((project:any)=>project._id===s.reportProjectId))||matches.find((project:any)=>project._id===s.projectId)||matches[0]||projects.find((project:any)=>project._id===s.projectId)||projects[0];
 if(!project)throw new Error('The selected project is no longer accessible. Activate the extension again.');
 const environment=s.environment||'production';
 const reports=await allReports({origin,projectId:project._id},s);
 return {theme:(await chrome.storage.local.get('theme')).theme||'system',page:tab.url!,reports,environment,projectId:project._id,projectName:project.name,projects:projects.map((item:any)=>({_id:item._id,name:item.name})),canCreateProjects:account.user?.role==='admin',side:(await chrome.storage.local.get('sidebarSide')).sidebarSide==='left'?'left':'right'};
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
type AutoActivation={enabled:boolean;portal:string;projectId:string;origins:string[];allSites?:boolean};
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
  try{await openSidebar(tab,undefined,true);}catch{/* Retry on the next navigation or toolbar click. */}
 }
}
async function updateBubblePreference(){
 for(const tab of await chrome.tabs.query({})){
  if(tab.id)await chrome.tabs.sendMessage(tab.id,{type:'bubble-preference',hideBubble:false}).catch(()=>{});
 }
}
chrome.runtime.onStartup.addListener(async()=>{await restoreOpenTabs();});
const opening=new Map<number,number>();
const manualOpening=new Set<number>();
async function openSidebar(tab:chrome.tabs.Tab,environment?:string,restore=false,toggle=false){
 if(tab.id&&manualOpening.has(tab.id))return;
 if(!restore&&tab.id)manualOpening.add(tab.id);
 try{await performOpenSidebar(tab,environment,restore,toggle);}
 finally{if(!restore&&tab.id)manualOpening.delete(tab.id);}
}
async function performOpenSidebar(tab:chrome.tabs.Tab,environment?:string,restore=false,toggle=false) {
 if(!tab.id||!tab.url||!/^https?:/.test(tab.url))throw new Error('Open a website (HTTP or HTTPS)');
 const current=await settings();const key=contextKey(tab.id);
 const stored=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 const samePair=stored?.token===current.token&&stored?.portal===current.portal&&stored?.projectId===current.projectId;
 const {hideBubble}=await chrome.storage.local.get('hideBubble');
 if(toggle&&samePair&&stored?.page===canonical(tab.url)&&stored.panelOpen){
  // A reload or dismissed host can leave the stored flag ahead of the actual UI.
  const result=await chrome.tabs.sendMessage(tab.id,{type:'close-panel'}).catch(()=>null);
  if(result?.closed===true){await chrome.storage.session.set({[key]:{...stored,panelOpen:false}});return;}
 }
 if(restore&&hideBubble&&!stored?.pendingReport){
  if(stored){await chrome.tabs.sendMessage(tab.id,{type:'dismiss'}).catch(()=>{});await chrome.storage.session.remove(key);}
  return;
 }
 const restoring=!!stored&&samePair&&new URL(stored.page).origin===new URL(tab.url).origin;
 if(restore&&!restoring&&!await automaticallyActive(current,new URL(tab.url).origin))return;
 const generation=(opening.get(tab.id)||0)+1;opening.set(tab.id,generation);
 const s:Activation={...current,environment:environment||(samePair?stored?.environment:undefined)||current.environment||'production',page:canonical(tab.url),visible:samePair?stored?.visible!==false:true,panelOpen:restore?!!stored?.pendingReport:true,temporary:!restore||!!stored?.pendingReport,pendingReport:samePair?stored?.pendingReport:undefined};
 if(samePair&&stored&&new URL(stored.page).origin===new URL(tab.url).origin)s.reportProjectId=stored.reportProjectId;
 const data=await pageData(tab,s);s.reportProjectId=data.projectId;await verifyPairing(s);
 const latestTab=await chrome.tabs.get(tab.id);if(opening.get(tab.id)!==generation||!latestTab.url||canonical(latestTab.url)!==s.page)return;
 const latest=(await chrome.storage.session.get(key))[key] as Activation|undefined;
 if(restore&&restoring&&latest){s.visible=latest.visible;s.panelOpen=!!latest.pendingReport;s.pendingReport=latest.pendingReport;}
 await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
 await chrome.storage.session.set({[key]:s});
 try{await chrome.tabs.sendMessage(tab.id,{type:'show',...data,hideBubble:hideBubble===true,temporary:s.temporary,pinsVisible:s.visible!==false,panelOpen:s.panelOpen!==false,focusReport:s.pendingReport});}
 catch(error){await chrome.storage.session.remove(key);throw error;}
 if(s.pendingReport){delete s.pendingReport;await chrome.storage.session.set({[key]:s});}
 await chrome.action.setPopup({popup:''});
 await chrome.storage.session.remove('sidebarError');
}
// A paired browser opens feedback directly from the toolbar, including new tabs.
void settings().then(s=>chrome.action.setPopup({popup:s.token?'':'popup.html'}));
chrome.action.onClicked.addListener(async(tab)=>{
 try{
  if(tab.url?.startsWith('file:')){await chrome.storage.session.remove('sidebarError');await chrome.action.setPopup({popup:'popup.html'});await chrome.action.openPopup();return;}
  await openSidebar(tab,undefined,false,true);
 }
 catch(error){
  await chrome.storage.session.set({sidebarError:(error as Error).message});
  await chrome.action.setPopup({popup:'popup.html'});
  await chrome.action.openPopup().catch(()=>{});
 }
});
chrome.commands.onCommand.addListener(async(command)=>{
 if(command!=='set-pin')return;
 try{const tab=await activeTab();await openSidebar(tab);await chrome.tabs.sendMessage(tab.id!,{type:'begin-pin'});}
 catch(error){await chrome.storage.session.set({sidebarError:(error as Error).message});await chrome.action.setPopup({popup:'popup.html'});await chrome.action.openPopup().catch(()=>{});}
});
chrome.tabs.onUpdated.addListener(async(id,change,tab)=>{
 if(change.status!=='complete'&&!(change.url&&tab.status!=='loading'))return;
 if(!tab.url||!/^https?:/.test(tab.url))return;
 if(change.status!=='complete'){const stored=(await chrome.storage.session.get(contextKey(id)))[contextKey(id)] as Activation|undefined;if(stored?.page===canonical(tab.url))return;}
 try{await openSidebar({...tab,id},undefined,true);}catch(error){await chrome.storage.session.set({sidebarError:(error as Error).message});}
});
chrome.tabs.onRemoved.addListener(id=>{opening.delete(id);void chrome.storage.session.remove([contextKey(id),'pdf:'+id]);});
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 (async()=>{
  if(message.type?.startsWith('pdf-')&&message.type!=='pdf-open'){
   if(sender.id!==chrome.runtime.id||!sender.tab?.id||sender.url!==chrome.runtime.getURL('pdf.html'))throw new Error('PDF viewer required');
   const s=(await chrome.storage.session.get('pdf:'+sender.tab.id))['pdf:'+sender.tab.id] as Activation|undefined;
   if(!s)throw new Error('Reopen Review PDF from the file tab.');
   await verifyPairing(s);
   const projects=await api('projects','GET',undefined,s);
   const project=projects.find((item:any)=>item._id===s.projectId);
   if(!project?.origins.some((location:string)=>fileLocationAllowsPage(s.page,location)))throw new Error('This file is not in the allowed locations for “'+(project?.name||'your paired project')+'”.');
   if(message.type==='pdf-context'){
    const reports=await allReports({page:s.page,projectId:project._id},s);
    return {page:s.page,projectName:project.name,reports,pendingReport:s.pendingReport};
   }
   if(message.type==='pdf-create'){
    if(!message.pdfPin||!message.screenshot)throw new Error('Place a pin on the PDF first.');
    return api('reports','POST',{projectId:s.projectId,page:s.page,environment:s.environment||'production',title:message.title,description:message.description,pdfPin:message.pdfPin,screenshot:message.screenshot,screenshotPin:{x:message.pdfPin.x,y:message.pdfPin.y}},s);
   }
   if(message.type==='pdf-detail'||message.type==='pdf-comment'){
    const path='reports/'+encodeURIComponent(message.id);
    const detail=await api(path,'GET',undefined,s);
    if(detail.report.page!==s.page||detail.report.projectId!==s.projectId)throw new Error('Feedback belongs to another file.');
    return message.type==='pdf-detail'?detail:api(path+'/comments','POST',{body:message.body},s);
   }
   throw new Error('Unknown PDF request');
  }
  const trusted=sender.id===chrome.runtime.id&&(!sender.tab||sender.url===chrome.runtime.getURL('settings.html'));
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
   const project=projects.find((p:any)=>p._id===s.projectId);
   const {autoActivation,hideBubble}=await chrome.storage.local.get(['autoActivation','hideBubble']) as {autoActivation?:AutoActivation;hideBubble?:boolean};
   const origins:string[]=project?websitePatterns:[];
   const activeByDefault=!!autoActivation?.enabled&&autoActivation.portal===s.portal&&autoActivation.projectId===s.projectId;
   const patterns=origins;
   return {paired:!!s.token,projectName:project?.name,locations:project?.origins||[],origins,patterns,activeByDefault,hideBubble:hideBubble===true,permissionGranted:patterns.length>0&&await chrome.permissions.contains({origins:patterns})};
  }
  if(trusted&&message.type==='save-preferences'){
   if(message.hideBubble===true){
    await chrome.storage.local.set({hideBubble:true});await restoreOpenTabs();return {ok:true};
   }
   if(message.activeByDefault!==true){await chrome.storage.local.set({hideBubble:false});await updateBubblePreference();await chrome.storage.local.remove('autoActivation');return {ok:true};}
   const s=await settings();const projects=await api('projects','GET',undefined,s);
   const project=projects.find((p:any)=>p._id===s.projectId);
   if(!project)throw new Error('Your paired project is no longer accessible. Sign in again.');
   if(!await chrome.permissions.contains({origins:websitePatterns}))throw new Error('Allow access to all websites to enable automatic activation.');
   await verifyPairing(s);
   await chrome.storage.local.set({hideBubble:false,autoActivation:{enabled:true,portal:s.portal,projectId:s.projectId,origins:[],allSites:true}});
   await restoreOpenTabs();return {ok:true};
  }
  if(trusted){
   if(message.type==='pdf-open'){
    const {s,page,project}=await fileContext(message.expectedPage,message.projectId);
    if(!project)throw new Error('Choose a project for this PDF.');
    const viewer=await chrome.tabs.create({url:'about:blank'});
    if(!viewer.id)throw new Error('Could not open PDF viewer');
    await chrome.storage.session.set({['pdf:'+viewer.id]:{...s,page}});
    await chrome.tabs.update(viewer.id,{url:chrome.runtime.getURL('pdf.html')});
    return {ok:true};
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
    return {filePage,portal:s.portal,environment:current?.environment||s.environment,paired:!!s.token,activated:!!current,visible:!!current?.visible,error:(await chrome.storage.session.get('sidebarError')).sidebarError||''};
   }
   if(message.type==='pair'){
    const url=new URL(message.portal);if(url.protocol!=='https:'&&!(url.protocol==='http:'&&['localhost','127.0.0.1'].includes(url.hostname)))throw new Error('Invalid portal URL');
    // Request synchronously while the popup click's user gesture is still active.
    // The worker owns the rest of sign-in even if Chrome closes the popup.
    const permission=chrome.permissions.request({origins:[url.origin+'/*']});
    const target=chrome.tabs.query({active:true,currentWindow:true}).then(tabs=>tabs[0]);
    if(!await permission)throw new Error('Portal permission was declined');
    const response=await portalFetch(url.origin+'/api/pair/exchange',{method:'POST',headers:{'Content-Type':'application/json','X-Fieldnote-Extension':chrome.runtime.getURL('').replace(/\/$/,'')},body:JSON.stringify({email:message.email,code:message.code})});const data=await response.json();if(!response.ok)throw new Error(data.error);
    await chrome.storage.local.set({portal:url.origin,token:data.token,projectId:data.projectId,environment:message.environment||'production'});
    await chrome.storage.local.remove('autoActivation');
    await chrome.storage.session.clear();
    try{
     const tab=await target;if(!tab)throw new Error('Signed in. Open a website (HTTP or HTTPS) to use the sidebar.');
     if(tab.url?.startsWith('file:'))return {ok:true,filePage:canonical(tab.url)};
     await openSidebar(tab,message.environment||'production');return {ok:true};
    }catch(error){
     const activationError=(error as Error).message;
     await chrome.storage.session.set({sidebarError:activationError});
     await chrome.action.setPopup({popup:'popup.html'});
     return {ok:true,activationError};
    }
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
    await openSidebar(await activeTab(),environment);return {ok:true};
   }
  }
  const tab=await fromPage(sender);const s=await activation(tab);
  if(message.type==='open-settings'){await chrome.runtime.openOptionsPage();return {ok:true};}
  if(message.type==='panel'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,panelOpen:message.open===true}});return {ok:true};}
  if(message.type==='side'){const side=message.side==='left'?'left':'right';await chrome.storage.local.set({sidebarSide:side});return {side};}
  if(message.type==='visibility'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,visible:message.visible===true}});return {ok:true};}
  if(message.type==='hide'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,visible:false}});return {ok:true};}
  if(message.type==='refresh')return pageData(tab,s);
  if(message.type==='create-project'){
   if(canonical(message.expectedPage)!==canonical(tab.url!))throw new Error('Page changed; reopen feedback before creating a project');
   await verifyPairing(s);
   return api('projects','POST',{name:message.name,origins:[new URL(tab.url!).origin]},s);
  }
  if(message.type==='create'){
   const data=await pageData(tab,s);
   const projectId=message.projectId===undefined?data.projectId:message.projectId;
   if(!data.projects.some((project:any)=>project._id===projectId))throw new Error('Choose a project you can access');
   if(canonical(message.expectedPage)!==canonical(tab.url!))throw new Error('Page changed after pin selection; activate again');
   const screenshot=await capture(tab);await verifyPairing(s);
   const report=await api('reports','POST',{projectId,page:tab.url,environment:s.environment||'production',title:message.title,description:message.description,pin:message.pin,viewport:message.viewport,screenshotPin:message.screenshotPin,screenshot},s);
   const latest=(await chrome.storage.session.get(contextKey(tab.id!)))[contextKey(tab.id!)] as Activation|undefined;
   if(latest?.page===s.page&&latest.token===s.token)await chrome.storage.session.set({[contextKey(tab.id!)]:{...latest,reportProjectId:projectId}});
   return report;
  }
  if(['detail','comment','status','navigate'].includes(message.type)){
   await pageData(tab,s);const detail=await api('reports/'+encodeURIComponent(message.id),'GET',undefined,s);
   if(new URL(detail.report.page).origin!==new URL(tab.url!).origin)throw new Error('Feedback is not on this website');
   if(message.type==='navigate'){await chrome.storage.session.set({[contextKey(tab.id!)]:{...s,pendingReport:message.id,panelOpen:true}});await chrome.tabs.update(tab.id!,{url:detail.report.page});return {ok:true};}
   if(message.type==='detail')return detail;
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
  if(!project?.origins.some((location:string)=>fileLocationAllowsPage(report.page,location)))throw new Error('This PDF is not in an accessible project’s allowed locations.');
  const s={...paired,pairedProjectId:paired.projectId,projectId:project._id,page:report.page,pendingReport:report._id};
  await verifyPairing(s);
  const viewer=await chrome.tabs.create({url:'about:blank'});
  if(!viewer.id)throw new Error('Could not open PDF viewer.');
  await chrome.storage.session.set({['pdf:'+viewer.id]:s});
  await chrome.tabs.update(viewer.id,{url:chrome.runtime.getURL('pdf.html')});
  return {ok:true};
 })().then(respond).catch(error=>respond({error:error.message}));
 return true;
});
