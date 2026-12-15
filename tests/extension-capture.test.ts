import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import ts from 'typescript';

async function worker(reportData:any[]=[],pairing:{restoreDelays?:number[];unpaired?:boolean;permission?:()=>Promise<boolean>;saved?:Record<string,unknown>;hasPermission?:boolean;projects?:any[];role?:string}={}) {
 const listeners = () => { const set = new Set<any>(); return {addListener:(fn:any)=>set.add(fn),removeListener:(fn:any)=>set.delete(fn),fire:(value:any)=>{for(const fn of set)fn(value);}}; };
 const activated=listeners(), focused=listeners(), removed=listeners();let draft=false;let stable=true;let toolbarClick:any,commandHandler:any,updatedHandler:any,startupHandler:any;const popups:any[]=[];
 let externalHandler:any,handler:any, active=1, captureHook:()=>void=()=>{},expired=false;
 const saved:any=pairing.saved||{portal:'https://portal.test',token:'secret',projectId:'p1',environment:'staging'};
 if(pairing.unpaired){delete saved.token;delete saved.projectId;}
 const permissions:any[]=[];let requestGate:Promise<void>|undefined;let requestStarted:(()=>void)|undefined;
 const session:any={}, posted:any[]=[], requests:any[]=[], messages:any[]=[];
 const tabs:any={1:{id:1,windowId:10,url:'https://project.test/a'},2:{id:2,windowId:10,url:'https://project.test/b'}};
 const storage=(data:any)=>({get:async(keys:any)=>keys===null?{...data}:typeof keys==='string'?{[keys]:data[keys]}:Object.fromEntries(keys.map((key:string)=>[key,data[key]])),set:async(values:any)=>Object.assign(data,JSON.parse(JSON.stringify(values))),remove:async(key:string|string[])=>{for(const item of Array.isArray(key)?key:[key])delete data[item];},clear:async()=>{for(const key of Object.keys(data))delete data[key];},setAccessLevel:async()=>{}});
 const chrome:any={permissions:{contains:async()=>pairing.hasPermission!==false,request:(value:any)=>{permissions.push(value);return pairing.permission?pairing.permission():Promise.resolve(true);}},commands:{onCommand:{addListener:(fn:any)=>{commandHandler=fn;}}},action:{setPopup:async(value:any)=>{popups.push(value.popup);},openPopup:async()=>{},onClicked:{addListener:(fn:any)=>{toolbarClick=fn;}}},runtime:{id:'extension',getURL:(path='')=> 'chrome-extension://extension/'+path,onStartup:{addListener:(fn:any)=>{startupHandler=fn;}},openOptionsPage:async()=>{},onMessage:{addListener:(fn:any)=>handler=fn},onMessageExternal:{addListener:(fn:any)=>externalHandler=fn}},storage:{local:storage(saved),session:storage(session)},scripting:{executeScript:async()=>{}},windows:{onFocusChanged:focused},tabs:{remove:async(id:number)=>{delete tabs[id];removed.fire(id);},create:async(values:any)=>{tabs[3]={id:3,windowId:10,...values};return tabs[3];},onUpdated:{addListener:(fn:any)=>{updatedHandler=fn;}},update:async(id:number,values:any)=>{if(values.url?.includes('/auth/extension-callback?')){assert.equal(tabs[id].url,'about:blank');assert.equal(session.pendingSignIn.tabId,id);assert.equal(session.pendingSignIn.state,new URL(values.url).searchParams.get('state'));}Object.assign(tabs[id],values);return tabs[id];},onActivated:activated,onRemoved:removed,query:async(query:any)=>query.active?[tabs[active]]:Object.values(tabs),get:async(id:number)=>({...tabs[id]}),sendMessage:async(id:number,message:any)=>{if(message.type==='resume-draft')return draft;if(message.type==='check-capture')return stable;messages.push({id,message});},captureVisibleTab:async()=>{captureHook();return 'data:image/png;base64,OTHER_TAB';}}};
 const fetch=async(url:string,options:any={})=>{requests.push({url,options});if(requestGate){requestStarted?.();await requestGate;}if(expired)return {ok:false,status:401,headers:new Headers({'content-type':'application/json'}),json:async()=>({error:'Authentication required'})};return {ok:true,headers:new Headers({'content-type':'application/json'}),json:async()=>{if(url.endsWith('/me'))return {user:{role:pairing.role||'member'}};if(options.method==='POST'&&url.endsWith('/projects')){const project={_id:'new-project',...JSON.parse(options.body)};pairing.projects=[...(pairing.projects||[{_id:'p1',name:'Project'}]),project];return project;}if(url.endsWith('/projects'))return pairing.projects||[{_id:'p1',name:'Project'}];if(url.includes('/reports?')){const params=new URL(url).searchParams;const offset=Number(params.get('offset')||0);return reportData.filter(r=>!r.projectId||r.projectId===params.get('projectId')).filter(r=>params.has('page')?r.page===params.get('page'):new URL(r.page).origin===params.get('origin')).slice(offset,offset+200);}if(options.method==='POST'&&url.endsWith('/mentions'))return {report:reportData.find(r=>url.endsWith('/'+r._id+'/mentions')),guests:[]};if(/\/reports\/[^/?]+$/.test(url))return {report:reportData.find(r=>url.endsWith('/'+r._id)),comments:[]};if(options.method==='POST'&&url.endsWith('/reports')){const body=JSON.parse(options.body);posted.push(body);return body;}return [];}};};
 const source=await readFile(new URL('../extension/src/background.ts',import.meta.url),'utf8');
 vm.runInNewContext(ts.transpileModule(source.replace('import.meta.env.VITE_PORTAL_ORIGIN',JSON.stringify('https://portal.test')),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{chrome,crypto,fetch,URL,URLSearchParams,Headers,console,setTimeout:pairing.restoreDelays?((resume:()=>void,ms:number)=>{pairing.restoreDelays!.push(ms);resume();}):setTimeout,exports:{}});
 const send=(message:any,id?:number)=>new Promise<any>(resolve=>handler(message,id?{id:'extension',tab:tabs[id],frameId:0}:{id:'extension'},resolve));
 const sendViewer=(message:any)=>new Promise<any>(resolve=>handler(message,{id:'extension',tab:tabs[3],url:'chrome-extension://extension/pdf.html'},resolve));
 const sendOptions=(message:any)=>new Promise<any>(resolve=>handler(message,{id:'extension',tab:{id:3},url:'chrome-extension://extension/settings.html'},resolve));
 return {tabs,session,move:()=>stable=false,draft:()=>draft=true,update:(id:number,url:string)=>updatedHandler(id,{url},{id,url,status:'loading'}),removeTab:chrome.tabs.remove,holdRequests:()=>{let release!:()=>void;const started=new Promise<void>(resolve=>{requestStarted=resolve;});requestGate=new Promise<void>(resolve=>{release=resolve;});return {started,release:()=>{requestGate=undefined;release();}};},external:(message:any,url='https://portal.test/inbox/test',frameId=0)=>new Promise<any>(resolve=>externalHandler(message,{url,frameId},resolve)),saved,sendViewer,sendOptions,startup:()=>startupHandler(),clearSession:()=>chrome.storage.session.clear(),revokePermission:()=>{pairing.hasPermission=false;},permissions,expire:()=>{expired=true;},send,posted,requests,messages,popups,complete:()=>updatedHandler(active,{status:'complete'},{...tabs[active],status:'complete'}),spa:()=>updatedHandler(active,{url:tabs[active].url},{...tabs[active],status:'complete'}),command:(name:string)=>commandHandler(name),clickToolbar:()=>toolbarClick(tabs[active]),activate:()=>send({type:'activate'}),navigate:(url:string)=>{tabs[active].url=url;},setActive:(id:number)=>{active=id;activated.fire({tabId:id,windowId:10});},capture:(fn:()=>void)=>{captureHook=fn;}};
}
const submission=(page='https://project.test/a')=>({type:'create',expectedPage:page,title:'Issue',description:'Details',pin:{selector:'h1',x:0.5,y:0.5},viewport:{width:1000,height:700}});

test('overlapping shortcuts wait for the same activation before starting placement',async()=>{
 const w=await worker(),hold=w.holdRequests();
 const first=w.command('set-pin');
 await hold.started;
 const second=w.command('set-pin');
 await new Promise(resolve=>setImmediate(resolve));
 assert.ok(!w.messages.some(item=>item.message.type==='begin-pin'));
 hold.release();
 await Promise.all([first,second]);
 assert.deepEqual(w.messages.map(item=>item.message.type).filter(type=>type==='show'||type==='begin-pin'),['show','begin-pin','begin-pin']);
 assert.equal(w.session.extensionError,undefined);
 assert.deepEqual(w.popups,[]);
});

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

test('activated tab toggles pins repeatedly and remembers state across settings requests',async()=>{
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

test('toolbar toggles on-page controls before and after pairing without fetching reports',async()=>{
 const manifest=JSON.parse(await readFile('extension/public/manifest.json','utf8'));
 assert.equal(manifest.action.default_popup,undefined);
 for(const unpaired of [true,false]){
  const w=await worker([],{unpaired});
  await w.clickToolbar();
  assert.deepEqual(w.popups,[]);
  assert.equal(w.messages.length,1);
  assert.equal(w.messages[0].id,1);
  assert.equal(w.messages[0].message.type,'toggle-toolbar');
  assert.equal((await w.send({type:'open-settings'},1)).ok,true);
  assert.deepEqual(w.requests,[]);
 }
});

test('toolbar prepares pins only for the requesting page and requires sign-in',async()=>{
 const page='https://project.test/a';
 const request={type:'prepare-pins',page};
 const signedOut=await worker([],{unpaired:true});
 assert.match((await signedOut.send(request,1)).error,/Sign in through Settings/);
 assert.equal(signedOut.requests.length,0);
 const w=await worker();
 assert.match((await w.send(request,2)).error,/page changed/);
 assert.equal(w.requests.length,0);
 assert.equal((await w.send(request,1)).ok,true);
 assert.equal(w.messages.at(-1).id,1);
 assert.equal(w.messages.at(-1).message.type,'show');
 assert.equal((await w.send(submission(),1)).error,undefined);
 assert.equal(w.posted.length,1);
});

test('pin shortcut activates any website before starting selection',async()=>{
 const w=await worker();await w.command('set-pin');
 assert.equal(w.messages.at(-2).message.type,'show');assert.equal(w.messages.at(-1).message.type,'begin-pin');
 assert.equal((await w.send({type:'settings'})).activated,true);
 const count=w.messages.length;w.navigate('https://other.test/');await w.command('set-pin');
 assert.equal(w.messages.length,count+2);assert.equal(w.messages.at(-1).message.type,'begin-pin');
});

test('reactivating pins preserves a hidden-pins preference',async()=>{
 const w=await worker();await w.activate();
 await w.send({type:'visibility',visible:false},1);await w.activate();
 assert.equal(w.messages.at(-1).message.type,'show');
 assert.equal(w.messages.at(-1).message.pinsVisible,false);
});

test('only current-page feedback reaches the tab, including matches beyond the first batch',async()=>{
 const reports=Array.from({length:205},(_,i)=>({_id:String(i),page:'https://project.test/'+i,environment:i%2?'production':'staging'}));
 reports[204].page='https://project.test/a';
 reports.push({_id:'other',page:'https://other.test/',environment:'staging'});
 const w=await worker(reports);await w.activate();
 assert.equal(w.messages.at(-1).message.reports.length,1);
 assert.equal(w.messages.at(-1).message.reports[0]._id,'204');
 const requests=w.requests.filter(r=>r.url.includes('/reports?'));assert.equal(requests.length,2);
 assert.equal(new URL(requests[0].url).searchParams.has('page'),false);
 assert.equal(new URL(requests[0].url).searchParams.has('environment'),false);
});
test('navigation restores pin visibility, without activating unrelated sites or tabs',async()=>{
 const w=await worker();await w.activate();
 await w.send({type:'visibility',visible:false},1);
 w.navigate('https://project.test/b');await w.complete();
 assert.equal(w.messages.at(-1).message.page,'https://project.test/b');assert.equal(w.messages.at(-1).message.pinsVisible,false);
 w.navigate('https://project.test/c');await w.spa();
 assert.equal(w.messages.at(-1).message.pinsVisible,false);
 let count=w.messages.length;w.navigate('https://other.test/');await w.complete();assert.equal(w.messages.length,count);
 w.setActive(2);await w.complete();assert.equal(w.messages.length,count);
});
test('mention searches stay on the active site and project and use the report endpoint',async()=>{
 const w=await worker([
  {_id:'a',page:'https://project.test/a',projectId:'p1'},
  {_id:'b',page:'https://project.test/a',projectId:'p2'},
  {_id:'c',page:'https://other.test/a',projectId:'p1'}
 ]);
 await w.activate();
 const search=(id:string)=>w.send({type:'mentions',id,query:'ali',after:''},1);
 assert.deepEqual((await search('a')).guests,[]);
 assert.equal(w.requests.at(-1).url,'https://portal.test/api/reports/a/mentions');
 assert.deepEqual(JSON.parse(w.requests.at(-1).options.body),{query:'ali',after:''});
 assert.match((await search('b')).error,/another project/);
 assert.match((await search('c')).error,/not on this website/);
});
test('clicking other-page feedback navigates and focuses that report after loading',async()=>{
 const report={_id:'r2',page:'https://project.test/b',environment:'production'};
 const w=await worker([report]);await w.activate();
 const count=w.requests.length;
 assert.equal((await w.send({type:'detail',id:'r2'},1)).report.page,report.page);
 assert.equal(w.requests.length-count,1);
 assert.equal((await w.send({type:'navigate',id:'r2'},1)).ok,true);
 await w.complete();assert.equal(w.messages.at(-1).message.page,report.page);assert.equal(w.messages.at(-1).message.focusReport,'r2');
 await w.complete();assert.equal(w.messages.at(-1).message.focusReport,undefined);
});

test('expired sign-in during pin submission returns to browser sign-in with recovery instructions',async()=>{
 const w=await worker();await w.send({type:'activate',environment:'staging'});w.expire();
 const result=await w.send(submission(),1);assert.match(result.error,/sign in again/);assert.equal(w.posted.length,0);
 assert.equal((await w.send({type:'settings'})).paired,false);assert.deepEqual(w.popups,[]);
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
 assert.deepEqual(w.popups,[]);
 await w.activate();
 assert.equal(w.messages.at(-1).message.type,'show');
 assert.ok(w.requests.every(r=>r.options.headers.Authorization==='Bearer '+token));
 assert.ok(!JSON.stringify(w.messages).includes(token));
 w.navigate('file:///D:/Shared/notes.pdf');
 assert.equal((await w.send({type:'pdf-open',expectedPage:'file:///D:/Shared/notes.pdf'})).ok,true);
 assert.equal((await w.sendViewer({type:'pdf-context'})).projectName,'Project');
 assert.ok((await w.send({type:'sign-out'},1)).error);
 assert.equal(w.saved.token,token);
 w.saved.theme='dark';
 assert.equal((await w.sendOptions({type:'sign-out'})).ok,true);
 assert.equal(w.requests.at(-1).url,'https://portal.test/api/auth/logout');
 assert.equal(w.requests.at(-1).options.credentials,'omit');
 assert.deepEqual({...w.saved},{theme:'dark'});assert.deepEqual(w.popups,[]);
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
 assert.equal(w.messages.length,before+1);
 const restarted=await worker([],{saved:w.saved});await restarted.startup();
 assert.equal(restarted.messages.length,2);assert.equal(restarted.messages[0].message.type,'show');
 assert.equal((await restarted.sendOptions({type:'preferences'})).activeByDefault,true);
});
test('restoring 61 tabs shares account requests and keeps the portal budget available',async()=>{
 const w=await worker();
 for(let id=3;id<=61;id++)w.tabs[id]={id,windowId:10,url:'https://site'+id+'.test/'};
 await w.sendOptions({type:'save-preferences',activeByDefault:true});
 assert.equal(w.messages.filter((item:any)=>item.message.type==='show').length,61);
 assert.equal(w.requests.filter((request:any)=>request.url.endsWith('/me')).length,1);
 assert.ok(w.requests.length<=64);
});
test('restoration schedules excess tab lookups instead of issuing a single burst',async()=>{
 const restoreDelays:number[]=[];
 const w=await worker([],{restoreDelays});
 for(let id=3;id<=105;id++)w.tabs[id]={id,windowId:10,url:'https://site'+id+'.test/'};
 await w.sendOptions({type:'save-preferences',activeByDefault:true});
 assert.equal(w.messages.filter((item:any)=>item.message.type==='show').length,105);
 assert.ok(restoreDelays.length>0&&Math.max(...restoreDelays)===20000);
});
test('automatic activation supports any website and respects revoked host permissions',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});await w.clearSession();
 let count=w.messages.length;w.navigate('https://other.test/');await w.complete();
 assert.equal(w.messages.length,count+1);
 w.navigate('http://another.test:8443/');await w.complete();assert.equal(w.messages.length,count+2);
 await w.clearSession();w.navigate('https://third.test/');w.revokePermission();await w.complete();assert.equal(w.messages.length,count+2);
});
test('activation captures notes on an unrelated website in the paired project',async()=>{
 const w=await worker();const page='https://inspiration.test/design?view=full';w.navigate(page);await w.activate();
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
 await w.sendOptions({type:'save-preferences',activeByDefault:false});
 const count=w.messages.length,requests=w.requests.length;
 w.navigate('https://project.test/another');await w.complete();
 assert.equal(w.messages.length,count);assert.equal(w.requests.length,requests);
 assert.equal(w.session['activation:1'],undefined);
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

test('updating a website screenshot captures the active viewport for the existing issue only',async()=>{
 const {pin,viewport,expectedPage:page}=submission();
 const screenshotPin={x:.8,y:.2,width:.1,height:.3};
 const w=await worker([{_id:'r1',projectId:'p1',page,pin}]);
 await w.activate();
 const result=await w.send({type:'update-screenshot',id:'r1',viewport,screenshotPin,screenshot:'untrusted'},1);
 assert.equal(result.error,undefined);
 const {url,options}=w.requests.at(-1);
 assert.equal(url,'https://portal.test/api/reports/r1/screenshot');
 assert.equal(options.method,'POST');
 assert.deepEqual(JSON.parse(options.body),{screenshot:'data:image/png;base64,OTHER_TAB',viewport,screenshotPin});
 assert.equal(w.posted.length,0);
});

test('screenshot updates reject the wrong project, page or missing pin before capturing',async()=>{
 const {pin,viewport,expectedPage:page}=submission();
 const w=await worker([
  {_id:'project',page,pin,projectId:'p2'},
  {_id:'page',page:page+'?other',pin,projectId:'p1'},
  {_id:'note',page,projectId:'p1'}
 ]);
 await w.activate();
 let captures=0;
 w.capture(()=>captures++);
 for(const id of ['project','page','note']){
  const result=await w.send({type:'update-screenshot',id,pin,viewport,screenshotPin:{x:.1,y:.3}},1);
  assert.match(result.error,/current page and project/);
 }
 assert.equal(captures,0);
 assert.ok(!w.requests.some(r=>r.options.method==='POST'));
});

test('screenshot updates discard captures after geometry, tab, or active project changes',async()=>{
 const {pin,viewport,expectedPage:page}=submission();
 for(const change of ['geometry','tab','project']){
  const w=await worker([{_id:'r1',page,pin,projectId:'p1'}]);
  await w.activate();
  w.capture(()=>{
   if(change==='geometry')w.move();
   if(change==='tab')w.setActive(2);
   if(change==='project')w.session['activation:1']={...w.session['activation:1'],reportProjectId:'p2'};
  });
  const result=await w.send({type:'update-screenshot',id:'r1',viewport,screenshotPin:{x:.1,y:.3}},1);
  assert.match(result.error,/page moved|tab|project changed/i);
  assert.ok(!w.requests.some(r=>r.options.method==='POST'));
 }
});

test('legacy hidden feedback tab keeps automatic activation paused',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});
 const restarted=await worker([],{saved:{...w.saved,hideBubble:true}});await restarted.startup();
 assert.equal(restarted.messages.length,0);
 assert.equal((await restarted.sendOptions({type:'preferences'})).activeByDefault,false);
});
test('appearance defaults to system and saved themes reach existing and future pins',async()=>{
 const w=await worker();await w.activate();assert.equal(w.messages.at(-1).message.theme,'system');
 assert.equal((await w.sendOptions({type:'save-theme',theme:'dark'})).ok,true);
 assert.equal(w.saved.theme,'dark');assert.equal(w.messages.at(-1).message.type,'theme');
 assert.equal(w.messages.at(-1).message.theme,'dark');
 w.setActive(2);await w.activate();assert.equal(w.messages.at(-1).message.theme,'dark');
 assert.ok((await w.send({type:'save-theme',theme:'light'},2)).error);
 assert.equal(w.saved.theme,'dark');
 assert.ok((await w.sendOptions({type:'save-theme',theme:'invalid'})).error);
 assert.equal((await w.sendOptions({type:'save-theme',theme:'system'})).ok,true);
});

test('local file feedback stays bound to the active file',async()=>{
 const page='file:///D:/Shared/Sample%20catalog.pdf';
 const w=await worker([{_id:'f1',page,title:'Existing note'},{_id:'f2',page:'file:///D:/Shared/Other.pdf'}]);
 w.navigate(page);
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
test('local file feedback reads all report batches for the selected file',async()=>{
 const page='file:///D:/Shared/Many.pdf';
 const w=await worker(Array.from({length:205},(_,i)=>({_id:String(i),page})));
 w.navigate(page);
 const result=await w.send({type:'file-feedback',expectedPage:page});
 assert.equal(result.reports.length,205);
 assert.equal(result.reports.at(-1)._id,'204');
});
test('local file feedback accepts local paths and rejects content-script messages',async()=>{
 const w=await worker();
 w.navigate('file:///D:/Shared-other/test.pdf');
 assert.equal((await w.send({type:'file-feedback'})).projectId,'p1');
 w.navigate('file:///D:/Shared/test.pdf');
 assert.match((await w.send({type:'file-create',title:'No context'})).error,/Reopen/);
 assert.ok((await w.send({type:'file-create',expectedPage:'file:///D:/Shared/test.pdf',title:'Untrusted'},1)).error);
 assert.equal(w.posted.length,0);
 w.expire();assert.ok((await w.send({type:'file-feedback'})).error);
});

test('toolbar opens the review viewer for local files without injecting scripts into the PDF',async()=>{
 const file='file:///D:/Shared/Sample%20Book.PDF';
 const w=await worker();w.navigate(file+'#page=2');await w.clickToolbar();
 assert.equal(w.tabs[3].url,'chrome-extension://extension/pdf.html');
 assert.equal(w.messages.length,0);
 assert.equal((await w.sendViewer({type:'pdf-context'})).page,file);
 const other=await worker();other.navigate('file:///D:/Elsewhere/Book.pdf');await other.clickToolbar();
 assert.equal((await other.sendViewer({type:'pdf-context'})).page,'file:///D:/Elsewhere/Book.pdf');
});
test('file viewer only accepts accessible projects',async()=>{
 const page='file:///D:/Shared/Book.pdf';
 const w=await worker([],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});
 w.navigate(page);await w.clickToolbar();
 assert.equal((await w.sendViewer({type:'pdf-context'})).projects.length,2);
 assert.ok((await w.sendViewer({type:'pdf-context',projectId:'p3'})).error);
 assert.equal((await w.sendViewer({type:'pdf-context',projectId:'p2'})).projectName,'Two');
 await w.sendViewer({type:'pdf-note',title:'File note',page:'file:///other.pdf'});
 assert.equal(w.posted[0].page,page);assert.equal(w.posted[0].projectId,'p2');
});

test('PDF mention searches verify the viewer, pairing, file and selected project in a single request',async()=>{
 const page='file:///D:/Shared/Book.pdf';
 const w=await worker([{_id:'ok',page,projectId:'p1'},{_id:'other',page:'file:///D:/Other.pdf',projectId:'p1'},{_id:'wrong',page,projectId:'p2'}]);
 w.navigate(page);
 await w.send({type:'pdf-open',expectedPage:page});
 const message={type:'pdf-mentions',id:'ok',query:'al',after:'alex@example.org'};
 const start=w.requests.length;
 assert.match((await w.send(message,1)).error,/PDF viewer required/);
 assert.match((await w.sendViewer({...message,projectId:'p2'})).error,/Choose a project/);
 assert.deepEqual((await w.sendViewer(message)).guests,[]);
 assert.equal(w.requests.length,start+1);
 const {url,options}=w.requests.at(-1);
 assert.equal(url,'https://portal.test/api/reports/ok/mentions');
 assert.equal(options.method,'POST');
 assert.deepEqual(JSON.parse(options.body),{query:message.query,after:message.after});
 for(const id of ['wrong','other'])assert.match((await w.sendViewer({...message,id})).error,/another file/);
 w.saved.token='changed';
 assert.match((await w.sendViewer(message)).error,/Pairing changed/);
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

test('PDF screenshot updates require the pinned page and omit stale markers for a revised document',async()=>{
 const page='file:///D:/Shared/Book.pdf',documentId='a'.repeat(64);
 const pin={x:.2,y:.1,width:.4,height:.3},pdfPin={...pin,pageNumber:2,documentId};
 const w=await worker([{_id:'r1',projectId:'p1',page,pdfPin},{_id:'other',projectId:'p1',page:'file:///D:/Other.pdf',pdfPin}]);
 w.navigate(page);await w.clickToolbar();
 const screenshot='data:image/png;base64,test';
 const request={type:'pdf-update-screenshot',id:'r1',projectId:'p1',pageNumber:2,documentId,screenshot};
 assert.match((await w.send(request,1)).error,/PDF viewer required/);
 assert.match((await w.sendViewer({...request,id:'other'})).error,/another file/);
 assert.match((await w.sendViewer({...request,pageNumber:1})).error,/pinned PDF page/);
 assert.match((await w.sendViewer({...request,projectId:'p2'})).error,/project/);
 assert.ok(!w.requests.some(r=>r.options.method==='POST'));
 assert.equal((await w.sendViewer(request)).error,undefined);
 const {url,options}=w.requests.at(-1);
 assert.equal(url,'https://portal.test/api/reports/r1/screenshot');
 assert.equal(options.method,'POST');
 assert.deepEqual(JSON.parse(options.body),{screenshot,screenshotPin:pin});
 assert.equal((await w.sendViewer({...request,documentId:'b'.repeat(64)})).error,undefined);
 assert.deepEqual(JSON.parse(w.requests.at(-1).options.body),{screenshot});
});

test('local file feedback defaults to the paired project',async()=>{
 const w=await worker();w.navigate('file:///d:/shared/%42ook.pdf');
 assert.equal((await w.send({type:'file-feedback'})).error,undefined);
 w.navigate('file:///E:/Shared/Book.pdf');assert.equal((await w.send({type:'file-feedback'})).projectId,'p1');
});

test('file feedback can switch to another accessible project',async()=>{
 const file='file:///D:/Shared/Book.pdf';
 const w=await worker([],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});w.navigate(file);
 assert.equal((await w.send({type:'file-feedback'})).projectId,'p1');
 await w.send({type:'file-create',expectedPage:file,projectId:'p2',title:'Chosen'});assert.equal(w.posted.at(-1).projectId,'p2');
 assert.ok((await w.send({type:'file-create',expectedPage:file,projectId:'p3',title:'Invalid'})).error);
});

test('portal PDF link opens authorized report project and selects its feedback',async()=>{
 const id='a'.repeat(24),page='file:///D:/Shared/book.pdf';
 const w=await worker([{_id:id,projectId:'p2',page}],{projects:[{_id:'p2',name:'PDF project'}]});
 assert.equal((await w.external({type:'open-pdf-feedback',id})).ok,true);
 const context=await w.sendViewer({type:'pdf-context'});
 assert.equal(context.page,page);assert.equal(context.projectName,'PDF project');assert.equal(context.pendingReport,id);
});
test('portal PDF links reject other origins, frames and invalid IDs and confirm local files',async()=>{
 const id='b'.repeat(24),w=await worker([{_id:id,projectId:'p1',page:'file:///C:/private/book.pdf'}]);
 assert.match((await w.external({type:'open-pdf-feedback',id},'https://evil.test')).error,/paired/);
 assert.match((await w.external({type:'open-pdf-feedback',id},'https://portal.test',1)).error,/paired/);
 assert.match((await w.external({type:'open-pdf-feedback',id:'bad'})).error,/Invalid/);
 assert.equal((await w.external({type:'open-pdf-feedback',id})).ok,true);
 assert.equal((await w.sendViewer({type:'pdf-context'})).confirmFile,true);
});



test('navigation restore and repeated activations cannot cancel a pending activation',async()=>{
 const w=await worker();await w.sendOptions({type:'save-preferences',activeByDefault:true});await w.clearSession();
 const pending=w.holdRequests();const opened=w.activate();await pending.started;
 await w.complete();
 const repeated=w.activate();
 pending.release();
 await Promise.all([opened,repeated]);
 assert.equal(w.messages.at(-1).message.type,'show');
});


test('website reports default to the paired project and explicitly scope pin lookups',async()=>{
 const projects=[{_id:'p1',name:'Home'},{_id:'p2',name:'Website'}];
 const w=await worker([],{projects});await w.activate();
 const shown=w.messages.at(-1).message;assert.equal(shown.projectId,'p1');assert.equal(shown.projects.length,2);
 assert.ok(w.requests.some(request=>request.url.includes('/reports?')&&new URL(request.url).searchParams.get('projectId')==='p1'));
 await w.send(submission(),1);assert.equal(w.posted[0].projectId,'p1');assert.equal(w.saved.projectId,'p1');
});
test('selected report projects stay local to each tab and reject inaccessible choices',async()=>{
 const projects=[{_id:'p1',name:'Home'},{_id:'p2',name:'Inspiration'}];
 const w=await worker([],{projects});await w.activate();
 assert.match((await w.send({...submission(),projectId:'private'},1)).error,/access/);assert.equal(w.posted.length,0);
 assert.equal((await w.send({...submission(),projectId:'p2'},1)).error,undefined);assert.equal(w.posted[0].projectId,'p2');
 assert.equal((await w.send({type:'refresh'},1)).projectId,'p2');
 w.setActive(2);await w.activate();assert.equal(w.messages.at(-1).message.projectId,'p1');assert.equal(w.saved.projectId,'p1');
});
test('website feedback keeps the paired project across sites',async()=>{
 const projects=[{_id:'p2',name:'Other'},{_id:'p1',name:'Home'}];
 const w=await worker([],{projects});await w.activate();assert.equal(w.messages.at(-1).message.projectId,'p1');
 w.navigate('https://unmatched.test/');await w.activate();assert.equal(w.messages.at(-1).message.projectId,'p1');
});
test('new projects can receive the pending report',async()=>{
 const w=await worker([],{role:'admin'});await w.activate();assert.equal(w.messages.at(-1).message.canCreateProjects,true);
 const project=await w.send({type:'create-project',expectedPage:'https://project.test/a',name:'New website'},1);
 assert.equal(project.name,'New website');
 assert.equal((await w.send({...submission(),projectId:project._id},1)).error,undefined);assert.equal(w.posted[0].projectId,project._id);
 w.navigate('https://project.test/next');assert.ok((await w.send({type:'create-project',expectedPage:'https://project.test/a',name:'Stale'},1)).error);
});

test('PDF can switch projects and save the original path without changing pairing',async()=>{
 const page='file:///home/zach/Downloads/Proof%201.pdf';
 const w=await worker([],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});
 w.navigate(page+'#page=2');await w.clickToolbar();
 const data=await w.sendViewer({type:'pdf-context'});
 assert.equal(data.projects.length,2);assert.equal(data.projectId,'p1');
 assert.equal((await w.sendViewer({type:'pdf-context',projectId:'p2'})).projectId,'p2');
 assert.ok((await w.sendViewer({type:'pdf-create-project',name:'Restricted'})).error);
 assert.ok((await w.sendViewer({type:'pdf-note',projectId:'p1',title:'Stale'})).error);
 const pin={pageNumber:2,x:.4,y:.6,documentId:'a'.repeat(64)};
 await w.sendViewer({type:'pdf-create',projectId:'p2',page:'file:///fake.pdf',title:'Pin',pdfPin:pin,screenshot:'data:image/png;base64,test'});
 assert.equal(w.posted[0].page,page);assert.equal(w.posted[0].projectId,'p2');assert.equal(w.saved.projectId,'p1');
});
test('admins can create a first project from PDF and website pins',async()=>{
 const w=await worker([],{projects:[],role:'admin'});
 w.navigate('file:///Users/sam/Review.pdf');await w.clickToolbar();
 const data=await w.sendViewer({type:'pdf-context'});
 assert.equal(data.canCreateProjects,true);assert.equal(data.projects.length,0);
 const project=await w.sendViewer({type:'pdf-create-project',name:'Proofs'});
 assert.equal((await w.sendViewer({type:'pdf-context',projectId:project._id})).projectName,'Proofs');
 const site=await worker([],{projects:[],role:'admin'});await site.activate();
 assert.equal(site.messages.at(-1).message.canCreateProjects,true);
 assert.equal(site.messages.at(-1).message.projects.length,0);
});

test('switch viewing project without creating a report and retain it on refresh',async()=>{
 const page='https://project.test/a';
 const w=await worker([{_id:'r2',page,projectId:'p2'}],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});
 await w.activate();
 assert.equal(w.messages.at(-1).message.reports.length,0);
 assert.equal((await w.send({type:'view-project',projectId:'p2'},1)).reports[0]._id,'r2');
 assert.equal((await w.send({type:'refresh'},1)).projectId,'p2');
 assert.equal(w.posted.length,0);
});

test('non-PDF local files list existing notes in the selected project',async()=>{
 const page='file:///D:/Shared/photo.png';
 const w=await worker([{_id:'r2',page,projectId:'p2',status:'resolved'}],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});
 w.navigate(page);await w.clickToolbar();
 assert.equal((await w.sendViewer({type:'pdf-context'})).reports.length,0);
 assert.equal((await w.sendViewer({type:'pdf-context',projectId:'p2'})).reports[0]._id,'r2');
});

test('turning off automatic activation preserves manually opened tabs',async()=>{
 const w=await worker();await w.activate();
 await w.sendOptions({type:'save-preferences',activeByDefault:true});
 await w.sendOptions({type:'save-preferences',activeByDefault:false});
 assert.equal(w.session['activation:1'].automatic,false);
 assert.equal(w.session['activation:2'],undefined);
});

test('rejects geometry drift during screenshot capture before persisting the report',async()=>{
 const w=await worker();await w.activate();w.capture(w.move);
 assert.match((await w.send(submission(),1)).error,/page moved/);
 assert.equal(w.posted.length,0);
});

test('shortcut grants permission without replacing an existing draft',async()=>{
 const w=await worker();await w.activate();w.draft();
 const count=w.messages.length;
 await w.command('set-pin');
 assert.equal(w.messages.length,count);
});

test('a linked report must belong to the requested project on this page',async()=>{
 const page='https://project.test/a';
 const w=await worker([{_id:'a',projectId:'p1',page},{_id:'b',projectId:'p2',page}],{projects:[{_id:'p1',name:'One'},{_id:'p2',name:'Two'}]});
 await w.activate();
 assert.match((await w.send({type:'view-project',projectId:'p2',reportId:'a'},1)).error,/unavailable/);
 assert.equal((await w.send({type:'refresh'},1)).projectId,'p1');
 assert.equal((await w.send({type:'view-project',projectId:'p2',reportId:'b'},1)).reports[0]._id,'b');
});
