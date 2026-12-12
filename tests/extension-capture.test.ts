import {fileLocationAllowsPage,matchingFileProjects} from '../src/lib/file-locations.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

async function worker(reportData:any[]=[],pairing:{unpaired?:boolean;permission?:()=>Promise<boolean>;saved?:Record<string,unknown>;hasPermission?:boolean;projects?:any[];role?:string}={}) {
 const listeners = () => { const set = new Set<any>(); return {addListener:(fn:any)=>set.add(fn),removeListener:(fn:any)=>set.delete(fn),fire:(value:any)=>{for(const fn of set)fn(value);}}; };
 const activated=listeners(), focused=listeners(), removed=listeners();let toolbarClick:any,commandHandler:any,updatedHandler:any,startupHandler:any;const popups:any[]=[];
 let externalHandler:any,handler:any, active=1, captureHook:()=>void=()=>{},expired=false;
 const saved:any=pairing.saved||{portal:'https://portal.test',token:'secret',projectId:'p1',environment:'staging'};
 if(pairing.unpaired){delete saved.token;delete saved.projectId;}
 const permissions:any[]=[];const panels:Record<number,boolean>={};let missingReceiver=false,requestGate:Promise<void>|undefined;let requestStarted:(()=>void)|undefined;
 const session:any={}, posted:any[]=[], requests:any[]=[], messages:any[]=[];
 const tabs:any={1:{id:1,windowId:10,url:'https://project.test/a'},2:{id:2,windowId:10,url:'https://project.test/b'}};
 const storage=(data:any)=>({get:async(keys:any)=>keys===null?{...data}:typeof keys==='string'?{[keys]:data[keys]}:Object.fromEntries(keys.map((key:string)=>[key,data[key]])),set:async(values:any)=>Object.assign(data,JSON.parse(JSON.stringify(values))),remove:async(key:string|string[])=>{for(const item of Array.isArray(key)?key:[key])delete data[item];},clear:async()=>{for(const key of Object.keys(data))delete data[key];},setAccessLevel:async()=>{}});
 const chrome:any={permissions:{contains:async()=>pairing.hasPermission!==false,request:(value:any)=>{permissions.push(value);return pairing.permission?pairing.permission():Promise.resolve(true);}},commands:{onCommand:{addListener:(fn:any)=>{commandHandler=fn;}}},action:{setPopup:async(value:any)=>{popups.push(value.popup);},openPopup:async()=>{},onClicked:{addListener:(fn:any)=>{toolbarClick=fn;}}},runtime:{id:'extension',getURL:(path='')=> 'chrome-extension://extension/'+path,onStartup:{addListener:(fn:any)=>{startupHandler=fn;}},openOptionsPage:async()=>{},onMessage:{addListener:(fn:any)=>handler=fn},onMessageExternal:{addListener:(fn:any)=>externalHandler=fn}},storage:{local:storage(saved),session:storage(session)},scripting:{executeScript:async()=>{}},windows:{onFocusChanged:focused},tabs:{remove:async(id:number)=>{delete tabs[id];removed.fire(id);},create:async(values:any)=>{tabs[3]={id:3,windowId:10,...values};return tabs[3];},onUpdated:{addListener:(fn:any)=>{updatedHandler=fn;}},update:async(id:number,values:any)=>{if(values.url?.includes('/auth/extension-callback?')){assert.equal(tabs[id].url,'about:blank');assert.equal(session.pendingSignIn.tabId,id);assert.equal(session.pendingSignIn.state,new URL(values.url).searchParams.get('state'));}Object.assign(tabs[id],values);return tabs[id];},onActivated:activated,onRemoved:removed,query:async(query:any)=>query.active?[tabs[active]]:Object.values(tabs),get:async(id:number)=>({...tabs[id]}),sendMessage:async(id:number,message:any)=>{messages.push({id,message});if(message.type==='show'){panels[id]=message.panelOpen!==false;missingReceiver=false;}if(message.type==='dismiss')panels[id]=false;if(message.type==='close-panel'){if(missingReceiver)throw new Error('Receiving end does not exist');const closed=panels[id]===true;panels[id]=false;return {closed};}},captureVisibleTab:async()=>{captureHook();return 'data:image/png;base64,OTHER_TAB';}}};
 const fetch=async(url:string,options:any={})=>{requests.push({url,options});if(requestGate){requestStarted?.();await requestGate;}if(expired)return {ok:false,status:401,headers:new Headers({'content-type':'application/json'}),json:async()=>({error:'Authentication required'})};return {ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>{if(url.endsWith('/me'))return {user:{role:pairing.role||'member'}};if(options.method==='POST'&&url.endsWith('/projects')){const project={_id:'new-project',...JSON.parse(options.body)};pairing.projects=[...(pairing.projects||[{_id:'p1',name:'Project',origins:['https://project.test']}]),project];return project;}if(url.endsWith('/projects'))return pairing.projects||[{_id:'p1',name:'Project',origins:['https://project.test','file:///D:/Shared/']}];if(url.includes('/reports?')){const params=new URL(url).searchParams;const offset=Number(params.get('offset')||0);return reportData.filter(r=>params.has('page')?r.page===params.get('page'):new URL(r.page).origin===params.get('origin')).slice(offset,offset+200);}if(/\/reports\/[^/?]+$/.test(url))return {report:reportData.find(r=>url.endsWith('/'+r._id)),comments:[]};if(options.method==='POST'&&url.endsWith('/reports')){const body=JSON.parse(options.body);posted.push(body);return body;}return [];}};};
 const source=await readFile(new URL('../extension/src/background.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source.replace('import.meta.env.VITE_PORTAL_ORIGIN',JSON.stringify('https://portal.test')),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{chrome,crypto,fetch,URL,URLSearchParams,Headers,console,exports:{},require:(path:string)=>{if(path==='../../src/lib/file-locations')return {fileLocationAllowsPage,matchingFileProjects};throw new Error('Unexpected module '+path);}});
 const send=(message:any,id?:number)=>new Promise<any>(resolve=>handler(message,id?{id:'extension',tab:tabs[id],frameId:0}:{id:'extension'},resolve));
 const sendViewer=(message:any)=>new Promise<any>(resolve=>handler(message,{id:'extension',tab:tabs[3],url:'chrome-extension://extension/pdf.html'},resolve));
 const sendOptions=(message:any)=>new Promise<any>(resolve=>handler(message,{id:'extension',tab:{id:3},url:'chrome-extension://extension/settings.html'},resolve));
 return {tabs,session,update:(id:number,url:string)=>updatedHandler(id,{url},{id,url,status:'loading'}),removeTab:chrome.tabs.remove,losePanel:(missing=false)=>{panels[active]=false;missingReceiver=missing;},holdRequests:()=>{let release!:()=>void;const started=new Promise<void>(resolve=>{requestStarted=resolve;});requestGate=new Promise<void>(resolve=>{release=resolve;});return {started,release:()=>{requestGate=undefined;release();}};},external:(message:any,url='https://portal.test/inbox/test',frameId=0)=>new Promise<any>(resolve=>externalHandler(message,{url,frameId},resolve)),saved,sendViewer,sendOptions,startup:()=>startupHandler(),clearSession:()=>chrome.storage.session.clear(),revokePermission:()=>{pairing.hasPermission=false;},permissions,expire:()=>{expired=true;},send,posted,requests,messages,popups,complete:()=>updatedHandler(active,{status:'complete'},{...tabs[active],status:'complete'}),spa:()=>updatedHandler(active,{url:tabs[active].url},{...tabs[active],status:'complete'}),command:(name:string)=>commandHandler(name),clickToolbar:()=>toolbarClick({...tabs[active]}),navigate:(url:string)=>{tabs[active].url=url;},setActive:(id:number)=>{active=id;activated.fire({tabId:id,windowId:10});},capture:(fn:()=>void)=>{captureHook=fn;}};
}
const submission=(page='https://project.test/a')=>({type:'create',expectedPage:page,title:'Issue',description:'Details',pin:{selector:'h1',x:0.5,y:0.5},viewport:{width:1000,height:700}});

test('capture rejects a tab switch before screenshot returns',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});w.capture(()=>w.setActive(2));
 const result=await w.send(submission(),1);assert.match(result.error||'',/capture|active|tab/i);assert.equal(w.posted.length,0);
});
test('capture rejects away-and-back switches even when final active tab matches',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});w.capture(()=>{w.setActive(2);w.setActive(1);});
 const result=await w.send(submission(),1);assert.match(result.error||'',/capture|active|tab/i);assert.equal(w.posted.length,0);
});
test('each tab retains its activation environment when another tab activates',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});w.setActive(2);await w.send({type:'activate',environment:'production'});w.setActive(1);
 const result=await w.send(submission(),1);assert.equal(result.error,undefined);assert.equal(w.posted[0].environment,'staging');
});
test('unactivated content cannot submit reports',async()=>{
 const w=await worker();const result=await w.send(submission(),1);assert.match(result.error||'',/activat/i);assert.equal(w.posted.length,0);
});

test('API calls omit browser cookies and use device authentication',async()=>{
 const w=await worker();const result=await w.send({type:'activate',environment:'staging'});
 assert.equal(result.error,undefined);assert.ok(w.requests.length>0);
 for(const {options} of w.requests){
  assert.equal(options.credentials,'omit');
  assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer secret');
  assert.equal(options.headers['X-Fieldnote-Extension'],'chrome-extension://extension');
 }
});

test('activated tab toggles pins repeatedly and remembers state when reopening popup',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});
 assert.equal((await w.send({type:'settings'})).visible,true);
 const count=w.requests.length;
 assert.equal((await w.send({type:'toggle',visible:false})).visible,false);
 assert.equal(w.requests.length,count,'hiding does not require a network request');
 let state=await w.send({type:'settings'});assert.equal(state.activated,true);assert.equal(state.visible,false);
 assert.equal(w.messages.at(-1).message.type,'hide');
 await w.send({type:'toggle',visible:true});
 state=await w.send({type:'settings'});assert.equal(state.activated,true);assert.equal(state.visible,true);
 assert.equal(w.messages.at(-1).message.type,'show');
 await w.send({type:'hide'},1);assert.equal((await w.send({type:'settings'})).visible,false);
 w.setActive(2);assert.equal((await w.send({type:'settings'})).activated,false);
 assert.match((await w.send({type:'toggle',visible:true})).error,/Activate/);
});
test('same-site navigation can show pins again without activation; other sites require activation',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});
 w.navigate('https://project.test/next');
 assert.equal((await w.send({type:'settings'})).activated,true);
 assert.equal((await w.send({type:'toggle',visible:true})).ok,true);
 assert.equal(w.messages.at(-1).message.page,'https://project.test/next');
 assert.equal(w.messages.at(-1).message.environment,'staging');
 w.navigate('https://different.test/');
 assert.equal((await w.send({type:'settings'})).activated,false);
 assert.match((await w.send({type:'toggle',visible:true})).error,/Activate/);
});

test('paired toolbar opens sidebar directly and reopens it after hiding without setup',async()=>{
 const w=await worker();await w.clickToolbar();
 assert.equal(w.popups.at(-1),'');
 assert.equal(w.messages.at(-1).message.type,'show');
 await w.send({type:'panel',open:false},1);
 await w.clickToolbar();assert.equal(w.messages.at(-1).message.type,'show');
 w.setActive(2);await w.clickToolbar();
 assert.equal(w.messages.at(-1).id,2);
 assert.equal(w.messages.at(-1).message.page,'https://project.test/b');
});
test('toolbar rejects browser-internal pages and recovers on websites',async()=>{
 const w=await worker();w.navigate('chrome://extensions/');await w.clickToolbar();
 assert.equal(w.messages.length,0);assert.equal(w.popups.at(-1),'popup.html');
 assert.match((await w.send({type:'settings'})).error,/Open a website/);
 w.navigate('https://project.test/a');await w.clickToolbar();
 assert.equal(w.popups.at(-1),'');assert.equal((await w.send({type:'settings'})).error,'');
});



test('pin visibility retains activation and side preference survives reopening',async()=>{
 const w=await worker();await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.side,'right');
 await w.send({type:'visibility',visible:false},1);
 let state=await w.send({type:'settings'});assert.equal(state.activated,true);assert.equal(state.visible,false);
 await w.send({type:'visibility',visible:true},1);
 state=await w.send({type:'settings'});assert.equal(state.visible,true);
 assert.equal((await w.send({type:'side',side:'left'},1)).side,'left');
 await w.send({type:'panel',open:false},1);await w.clickToolbar();assert.equal(w.messages.at(-1).message.side,'left');
 w.setActive(2);await w.clickToolbar();assert.equal(w.messages.at(-1).message.side,'left');
 await w.send({type:'side',side:'right'},2);
 await w.send({type:'panel',open:false},2);await w.clickToolbar();assert.equal(w.messages.at(-1).message.side,'right');
});

test('pin shortcut activates any website before starting selection',async()=>{
 const w=await worker();await w.command('set-pin');
 assert.equal(w.messages.at(-2).message.type,'show');assert.equal(w.messages.at(-1).message.type,'begin-pin');
 assert.equal((await w.send({type:'settings'})).activated,true);
 const count=w.messages.length;w.navigate('https://other.test/');await w.command('set-pin');
 assert.equal(w.messages.length,count+2);assert.equal(w.messages.at(-1).message.type,'begin-pin');
});

test('reopening the sidebar preserves a hidden-pins preference',async()=>{
 const w=await worker();await w.clickToolbar();
 await w.send({type:'visibility',visible:false},1);await w.send({type:'panel',open:false},1);await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.type,'show');
 assert.equal(w.messages.at(-1).message.pinsVisible,false);
});

test('website feedback includes other pages and environments beyond the first batch',async()=>{
 const reports=Array.from({length:205},(_,i)=>({_id:String(i),page:'https://project.test/'+i,environment:i%2?'production':'staging'}));
 reports.push({_id:'other',page:'https://other.test/',environment:'staging'});
 const w=await worker(reports);await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.reports.length,205);
 const requests=w.requests.filter(r=>r.url.includes('/reports?'));assert.equal(requests.length,2);
 assert.equal(new URL(requests[0].url).searchParams.has('page'),false);
 assert.equal(new URL(requests[0].url).searchParams.has('environment'),false);
});
test('navigation restores independent panel and pin states, without activating unrelated sites or tabs',async()=>{
 const w=await worker();await w.clickToolbar();
 await w.send({type:'visibility',visible:false},1);
 w.navigate('https://project.test/b');await w.complete();
 assert.equal(w.messages.at(-1).message.page,'https://project.test/b');assert.equal(w.messages.at(-1).message.panelOpen,false);assert.equal(w.messages.at(-1).message.pinsVisible,false);
 await w.send({type:'panel',open:false},1);w.navigate('https://project.test/c');await w.spa();
 assert.equal(w.messages.at(-1).message.panelOpen,false);assert.equal(w.messages.at(-1).message.pinsVisible,false);
 let count=w.messages.length;w.navigate('https://other.test/');await w.complete();assert.equal(w.messages.length,count);
 w.setActive(2);await w.complete();assert.equal(w.messages.length,count);
});
test('clicking other-page feedback navigates and focuses that report after loading',async()=>{
 const report={_id:'r2',page:'https://project.test/b',environment:'production'};
 const w=await worker([report]);await w.clickToolbar();
 assert.equal((await w.send({type:'detail',id:'r2'},1)).report.page,report.page);
 assert.equal((await w.send({type:'navigate',id:'r2'},1)).ok,true);
 await w.complete();assert.equal(w.messages.at(-1).message.page,report.page);assert.equal(w.messages.at(-1).message.focusReport,'r2');
 await w.complete();assert.equal(w.messages.at(-1).message.focusReport,undefined);
});

test('expired sign-in during pin submission returns to browser sign-in with recovery instructions',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});w.expire();
 const result=await w.send(submission(),1);assert.match(result.error,/sign in again/);assert.equal(w.posted.length,0);
 assert.equal((await w.send({type:'settings'})).paired,false);assert.equal(w.popups.at(-1),'popup.html');
});

const signIn={type:'sign-in'};
const token='k'.repeat(43),userId='c'.repeat(24),fragment='#token='+token+'&user='+userId;
test('sign-in saves the pending tab before navigation and consumes only one exact callback',async()=>{
 const w=await worker([],{unpaired:true});
 assert.ok((await w.send(signIn,1)).error);
 assert.equal(w.session.pendingSignIn,undefined);
 const now=Date.now();
 assert.equal((await w.send(signIn)).ok,true);
 const {tabId,state,expires}=w.session.pendingSignIn;
 assert.match(state,/^[a-f0-9]{64}$/);assert.ok(expires>=now+900000&&expires<=Date.now()+900000);
 const callback=w.tabs[tabId].url;
 assert.equal(callback,'https://portal.test/auth/extension-callback?state='+state);
 await w.update(2,callback+fragment);
 for(const url of [callback,callback.replace('portal.test','evil.test')+fragment,callback.replace('callback','callback/extra')+fragment,callback.replace(state,'b'.repeat(64))+fragment,callback+'#token=bad',callback+fragment+'&token=again']){
  await w.update(tabId,url);
  assert.equal(w.saved.token,undefined);assert.equal(w.session.pendingSignIn.state,state);
 }
 await Promise.all([w.update(tabId,callback+fragment),w.update(tabId,callback+fragment.replace(token,'z'.repeat(43)))]);
 assert.equal(w.saved.token,token);assert.equal(w.saved.userId,userId);
 assert.equal(w.tabs[tabId],undefined);assert.equal(w.session.pendingSignIn,undefined);
 assert.equal(w.popups.at(-1),'');
 await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.type,'show');
 assert.ok(w.requests.every(r=>r.options.headers.Authorization==='Bearer '+token));
 assert.ok(!JSON.stringify(w.messages).includes(token));
 w.navigate('file:///D:/Shared/notes.pdf');
 assert.equal((await w.send({type:'pdf-open',expectedPage:'file:///D:/Shared/notes.pdf'})).ok,true);
 assert.equal((await w.sendViewer({type:'pdf-context'})).projectName,'Project');
 assert.ok((await w.send({type:'sign-out'},1)).error);
 assert.equal(w.saved.token,token);
 assert.equal((await w.sendOptions({type:'sign-out'})).ok,true);
 assert.equal(w.requests.at(-1).url,'https://portal.test/api/auth/logout');
 assert.equal(w.requests.at(-1).options.credentials,'omit');
 assert.deepEqual(Object.keys(w.saved),[]);assert.equal(w.popups.at(-1),'popup.html');
 await w.update(tabId,callback+fragment);
 assert.equal(w.saved.token,undefined);
});
test('expired or closed sign-in tabs cannot complete login',async()=>{
 const w=await worker([],{unpaired:true});
 await w.send(signIn);const first=w.session.pendingSignIn;
 first.expires=Date.now();
 await w.update(first.tabId,w.tabs[first.tabId].url+fragment);
 assert.equal(w.saved.token,undefined);
 assert.equal(w.session.pendingSignIn,undefined);
 await w.send(signIn);
 assert.notEqual(w.session.pendingSignIn.state,first.state);
 const {tabId}=w.session.pendingSignIn,url=w.tabs[tabId].url;
 await w.removeTab(tabId);
 await w.update(tabId,url+fragment);
 assert.equal(w.session.pendingSignIn,undefined);
 assert.equal(w.saved.token,undefined);
});

test('automatic activation is off by default on newly opened sites',async()=>{
 const w=await worker();await w.complete();assert.equal(w.messages.length,0);assert.equal(w.requests.length,0);
 assert.equal((await w.sendOptions({type:'preferences'})).activeByDefault,false);
});
test('saved automatic activation restores reopened sites and survives a browser restart',async()=>{
 const w=await worker();assert.equal((await w.sendOptions({type:'save-preferences',activeByDefault:true})).ok,true);
 await w.clearSession();const before=w.messages.length;await w.complete();
 assert.equal(w.messages.length,before+1);assert.equal(w.messages.at(-1).message.panelOpen,false);
 const restarted=await worker([],{saved:w.saved});await restarted.startup();
 assert.equal(restarted.messages.length,2);assert.equal(restarted.messages[0].message.type,'show');
 assert.equal((await restarted.sendOptions({type:'preferences'})).activeByDefault,true);
});
test('automatic activation supports any website and respects revoked host permissions',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});await w.clearSession();
 let count=w.messages.length;w.navigate('https://other.test/');await w.complete();
 assert.equal(w.messages.length,count+1);
 w.navigate('http://another.test:8443/');await w.complete();assert.equal(w.messages.length,count+2);
 await w.clearSession();w.navigate('https://third.test/');w.revokePermission();await w.complete();assert.equal(w.messages.length,count+2);
});
test('toolbar captures notes on an unrelated website in the paired project',async()=>{
 const w=await worker();const page='https://inspiration.test/design?view=full';w.navigate(page);await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.type,'show');
 const result=await w.send(submission(page),1);assert.equal(result.error,undefined);
 assert.equal(w.posted[0].page,page);assert.equal(w.posted[0].projectId,'p1');
});
test('legacy automatic activation stays limited until all-site access is enabled',async()=>{
 const w=await worker([],{saved:{portal:'https://portal.test',token:'secret',projectId:'p1',autoActivation:{enabled:true,portal:'https://portal.test',projectId:'p1',origins:['https://project.test']}}});
 w.navigate('https://other.test/');await w.complete();assert.equal(w.messages.length,0);
});
test('disabling automatic activation keeps newly opened sites inactive',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});
 await w.sendOptions({type:'save-preferences',activeByDefault:false});await w.clearSession();
 const count=w.messages.length;await w.complete();assert.equal(w.messages.length,count);
});
test('automatic activation requires site permission and only extension UI can change it',async()=>{
 const w=await worker([],{hasPermission:false});
 assert.match((await w.sendOptions({type:'save-preferences',activeByDefault:true})).error,/Allow access/);
 assert.equal(w.saved.autoActivation,undefined);
 assert.ok((await w.send({type:'save-preferences',activeByDefault:true},1)).error);
 assert.equal(w.saved.autoActivation,undefined);
});
test('automatic activation is bound to the paired project and still validates server access',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});await w.clearSession();
 w.saved.projectId='different-project';let count=w.messages.length,requests=w.requests.length;await w.complete();
 assert.equal(w.messages.length,count);assert.equal(w.requests.length,requests);
 w.saved.projectId='p1';w.expire();await w.complete();assert.equal(w.messages.slice(count).filter(m=>m.message.type!=='dismiss').length,0);
 assert.equal((await w.send({type:'settings'})).paired,false);
});

test('automatic activation gives actionable recovery when Chrome requires a gesture for screenshot capture',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});
 w.capture(()=>{throw new Error("Either the '<all_urls>' or 'activeTab' permission is required.");});
 const result=await w.send(submission(),1);
 assert.match(result.error,/pinning keyboard shortcut/);assert.equal(w.posted.length,0);
 assert.equal((await w.send({type:'settings'})).paired,true);
});

test('screenshot pin coordinates are preserved independently of element-relative pin offsets',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});
 const result=await w.send({...submission(),screenshotPin:{x:.8,y:.2}},1);assert.equal(result.error,undefined);
 assert.equal(w.posted[0].screenshotPin.x,.8);assert.equal(w.posted[0].screenshotPin.y,.2);
 assert.equal(w.posted[0].pin.x,.5);assert.equal(w.posted[0].pin.y,.5);
});

test('toolbar toggles a temporary panel and navigation does not reopen it',async()=>{
 const w=await worker();await w.clickToolbar();
 assert.equal(w.messages.at(-1).message.temporary,true);
 await w.clickToolbar();assert.equal(w.messages.at(-1).message.type,'close-panel');
 await w.clickToolbar();assert.equal(w.messages.at(-1).message.panelOpen,true);
 await w.complete();assert.equal(w.messages.at(-1).message.panelOpen,false);
 assert.equal(w.messages.at(-1).message.temporary,false);
});
test('hidden bubble pauses automatic activation and temporary feedback disappears on navigation',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});
 assert.equal((await w.sendOptions({type:'save-preferences',activeByDefault:true,hideBubble:true})).ok,true);
 assert.equal((await w.sendOptions({type:'preferences'})).hideBubble,true);
 await w.clickToolbar();assert.equal(w.messages.at(-1).message.hideBubble,true);
 assert.equal(w.messages.at(-1).message.temporary,true);
 w.navigate('https://project.test/next');await w.spa();
 assert.equal(w.messages.at(-1).message.type,'dismiss');
 assert.equal((await w.send({type:'settings'})).activated,false);
 const restarted=await worker([],{saved:w.saved});await restarted.startup();assert.equal(restarted.messages.length,0);
});

test('appearance defaults to system and saved themes reach existing and future sidebars',async()=>{
 const w=await worker();await w.clickToolbar();assert.equal(w.messages.at(-1).message.theme,'system');
 assert.equal((await w.sendOptions({type:'save-theme',theme:'dark'})).ok,true);
 assert.equal(w.saved.theme,'dark');assert.equal(w.messages.at(-1).message.type,'theme');
 assert.equal(w.messages.at(-1).message.theme,'dark');
 w.setActive(2);await w.clickToolbar();assert.equal(w.messages.at(-1).message.theme,'dark');
 assert.ok((await w.send({type:'save-theme',theme:'light'},2)).error);
 assert.equal(w.saved.theme,'dark');
 assert.ok((await w.sendOptions({type:'save-theme',theme:'invalid'})).error);
 assert.equal((await w.sendOptions({type:'save-theme',theme:'system'})).ok,true);
});

test('local file toolbar opens popup and feedback stays bound to the approved file',async()=>{
 const page='file:///D:/Shared/Sample%20catalog.pdf';
 const w=await worker([{_id:'f1',page,title:'Existing note'},{_id:'f2',page:'file:///D:/Shared/Other.pdf'}]);
 w.navigate(page);await w.clickToolbar();
 assert.equal(w.popups.at(-1),'popup.html');
 assert.equal((await w.send({type:'settings'})).filePage,page);
 const context=await w.send({type:'file-feedback',expectedPage:page});
 assert.equal(context.error,undefined);assert.equal(context.reports.length,1);
 assert.equal(context.reports[0]._id,'f1');
 const saved=await w.send({type:'file-create',expectedPage:page,title:'PDF issue',description:'Page 3'});
 assert.equal(saved.error,undefined);assert.equal(w.posted[0].page,page);
 assert.equal(w.posted[0].projectId,'p1');assert.equal(w.posted[0].screenshot,undefined);
 assert.equal(w.messages.length,0,'PDF feedback does not inject or message the viewer');
 w.navigate('file:///D:/Shared/Other.pdf');
 assert.match((await w.send({type:'file-create',expectedPage:page,title:'Wrong file'})).error,/changed/);
 assert.equal(w.posted.length,1);
});
test('the local file popup reads all report batches for the selected file',async()=>{
 const page='file:///D:/Shared/Many.pdf';
 const w=await worker(Array.from({length:205},(_,i)=>({_id:String(i),page})));
 w.navigate(page);
 const result=await w.send({type:'file-feedback',expectedPage:page});
 assert.equal(result.reports.length,205);
 assert.equal(result.reports.at(-1)._id,'204');
});
test('local file feedback rejects unapproved paths and content-script messages',async()=>{
 const w=await worker();
 w.navigate('file:///D:/Shared-other/test.pdf');
 assert.match((await w.send({type:'file-feedback'})).error,/allowed locations/);
 w.navigate('file:///D:/Shared/test.pdf');
 assert.match((await w.send({type:'file-create',title:'No context'})).error,/Reopen/);
 assert.ok((await w.send({type:'file-create',expectedPage:'file:///D:/Shared/test.pdf',title:'Untrusted'},1)).error);
 assert.equal(w.posted.length,0);
 w.expire();assert.ok((await w.send({type:'file-feedback'})).error);
});

test('PDF viewer is bound to its source file and pairing, not arbitrary message URLs',async()=>{
 const file='file:///D:/Shared/Book.pdf';
 const w=await worker();w.navigate(file);
 assert.equal((await w.send({type:'pdf-open',expectedPage:file})).error,undefined);
 const context=await w.sendViewer({type:'pdf-context'});assert.equal(context.page,file);
 const pin={pageNumber:2,x:.3,y:.7,documentId:'a'.repeat(64)};
 const result=await w.sendViewer({type:'pdf-create',page:'file:///other.pdf',title:'PDF pin',pdfPin:pin,screenshot:'data:image/png;base64,test'});
 assert.equal(result.error,undefined);assert.equal(w.posted[0].page,file);
 assert.deepEqual(w.posted[0].pdfPin,pin);assert.deepEqual(w.posted[0].screenshotPin,{x:.3,y:.7});
 assert.ok((await w.send({type:'pdf-create',pdfPin:pin},1)).error);
 w.saved.token='changed';assert.match((await w.sendViewer({type:'pdf-context'})).error,/Pairing changed/);
});

test('extension accepts equivalent Windows file URLs and names the paired project on mismatch',async()=>{
 const w=await worker();w.navigate('file:///d:/shared/%42ook.pdf');
 assert.equal((await w.send({type:'file-feedback'})).error,undefined);
 w.navigate('file:///E:/Shared/Book.pdf');assert.match((await w.send({type:'file-feedback'})).error,/any project you can access/);
 const preferences=await w.send({type:'preferences'});assert.ok(preferences.locations.includes('file:///D:/Shared/'));
});

test('file feedback auto-selects the most specific matching project independently of pairing',async()=>{
 const file='file:///D:/Shared/Book.pdf';
 const w=await worker([],{projects:[{_id:'p1',name:'Paired',origins:['https://project.test']},{_id:'p2',name:'Shared',origins:['file:///D:/Shared/']},{_id:'p3',name:'Catalog',origins:[file]}]});
 w.navigate(file);const context=await w.send({type:'file-feedback'});assert.equal(context.projectId,'p3');assert.equal(context.projectName,'Catalog');
 await w.send({type:'file-create',expectedPage:file,title:'File note'});assert.equal(w.posted.at(-1).projectId,'p3');
 assert.ok(w.requests.some(request=>request.url.includes('projectId=p3')));
 assert.equal((await w.send({type:'pdf-open',expectedPage:file})).error,undefined);
 assert.equal((await w.sendViewer({type:'pdf-context'})).projectName,'Catalog');
 await w.sendViewer({type:'pdf-create',title:'PDF note',pdfPin:{pageNumber:1,x:.5,y:.5,documentId:'a'.repeat(64)},screenshot:'data:image/png;base64,test'});assert.equal(w.posted.at(-1).projectId,'p3');
 assert.equal(w.saved.projectId,'p1','automatic routing does not change the sign-in');
});
test('equally matching file projects require a choice before saving',async()=>{
 const file='file:///D:/Shared/Book.pdf';
 const w=await worker([],{projects:[{_id:'p1',name:'One',origins:[file]},{_id:'p2',name:'Two',origins:[file]}]});w.navigate(file);
 assert.equal((await w.send({type:'file-feedback'})).projectId,'');
 assert.match((await w.send({type:'file-create',expectedPage:file,title:'No choice'})).error,/Choose a project/);
 await w.send({type:'file-create',expectedPage:file,projectId:'p2',title:'Chosen'});assert.equal(w.posted.at(-1).projectId,'p2');
 assert.ok((await w.send({type:'file-create',expectedPage:file,projectId:'p3',title:'Invalid'})).error);
});

test('portal PDF link opens authorized report project and selects its feedback',async()=>{
 const id='a'.repeat(24),page='file:///D:/Shared/book.pdf';
 const w=await worker([{_id:id,projectId:'p2',page}],{projects:[{_id:'p2',name:'PDF project',origins:['file:///D:/Shared/']}]});
 assert.equal((await w.external({type:'open-pdf-feedback',id})).ok,true);
 const context=await w.sendViewer({type:'pdf-context'});
 assert.equal(context.page,page);assert.equal(context.projectName,'PDF project');assert.equal(context.pendingReport,id);
});
test('portal PDF links reject other origins, frames, invalid IDs and disallowed files',async()=>{
 const id='b'.repeat(24),w=await worker([{_id:id,projectId:'p1',page:'file:///C:/private/book.pdf'}]);
 assert.match((await w.external({type:'open-pdf-feedback',id},'https://evil.test')).error,/paired/);
 assert.match((await w.external({type:'open-pdf-feedback',id},'https://portal.test',1)).error,/paired/);
 assert.match((await w.external({type:'open-pdf-feedback',id:'bad'})).error,/Invalid/);
 assert.match((await w.external({type:'open-pdf-feedback',id})).error,/allowed locations/);
});


test('one toolbar click reopens a missing or hidden sidebar despite stale saved state',async()=>{
 for(const missing of [false,true]){
  const w=await worker();await w.clickToolbar();w.losePanel(missing);
  await w.clickToolbar();assert.equal(w.messages.at(-1).message.type,'show');assert.equal(w.messages.at(-1).message.panelOpen,true);
  assert.equal((await w.send({type:'settings'})).error,'');
 }
});
test('popup activation opens an already active sidebar instead of toggling it shut',async()=>{
 const w=await worker();await w.clickToolbar();
 assert.equal((await w.send({type:'activate',environment:'staging'})).ok,true);
 assert.equal(w.messages.at(-1).message.type,'show');assert.equal(w.messages.at(-1).message.panelOpen,true);
});
test('navigation restore and repeated clicks cannot cancel a pending toolbar opening',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});await w.clearSession();
 const pending=w.holdRequests();const opened=w.clickToolbar();await pending.started;
 await w.complete();await w.clickToolbar();pending.release();await opened;
 assert.equal(w.messages.at(-1).message.type,'show');assert.equal(w.messages.at(-1).message.panelOpen,true);
});


test('website reports default to the matching project and explicitly scope the sidebar',async()=>{
 const projects=[{_id:'p1',name:'Home',origins:['https://home.test']},{_id:'p2',name:'Website',origins:['https://project.test']}];
 const w=await worker([],{projects});await w.clickToolbar();
 const shown=w.messages.at(-1).message;assert.equal(shown.projectId,'p2');assert.equal(shown.projects.length,2);
 assert.ok(w.requests.some(request=>request.url.includes('/reports?')&&new URL(request.url).searchParams.get('projectId')==='p2'));
 await w.send(submission(),1);assert.equal(w.posted[0].projectId,'p2');assert.equal(w.saved.projectId,'p1');
});
test('selected report projects stay local to each tab and reject inaccessible choices',async()=>{
 const projects=[{_id:'p1',name:'Home',origins:['https://project.test']},{_id:'p2',name:'Inspiration',origins:['https://elsewhere.test']}];
 const w=await worker([],{projects});await w.clickToolbar();
 assert.match((await w.send({...submission(),projectId:'private'},1)).error,/access/);assert.equal(w.posted.length,0);
 assert.equal((await w.send({...submission(),projectId:'p2'},1)).error,undefined);assert.equal(w.posted[0].projectId,'p2');
 assert.equal((await w.send({type:'refresh'},1)).projectId,'p2');
 w.setActive(2);await w.clickToolbar();assert.equal(w.messages.at(-1).message.projectId,'p1');assert.equal(w.saved.projectId,'p1');
});
test('unmatched websites fall back to the paired project and same-origin ties prefer it',async()=>{
 const projects=[{_id:'p2',name:'Other',origins:['https://project.test']},{_id:'p1',name:'Home',origins:['https://project.test']}];
 const w=await worker([],{projects});await w.clickToolbar();assert.equal(w.messages.at(-1).message.projectId,'p1');
 w.navigate('https://unmatched.test/');await w.clickToolbar();assert.equal(w.messages.at(-1).message.projectId,'p1');
});
test('new projects use the verified current website and can receive the pending report',async()=>{
 const w=await worker([],{role:'admin'});await w.clickToolbar();assert.equal(w.messages.at(-1).message.canCreateProjects,true);
 const project=await w.send({type:'create-project',expectedPage:'https://project.test/a',name:'New website',origins:['https://forged.test']},1);
 assert.equal(project.name,'New website');assert.equal(project.origins[0],'https://project.test');
 assert.equal((await w.send({...submission(),projectId:project._id},1)).error,undefined);assert.equal(w.posted[0].projectId,project._id);
 w.navigate('https://project.test/next');assert.ok((await w.send({type:'create-project',expectedPage:'https://project.test/a',name:'Stale'},1)).error);
});
