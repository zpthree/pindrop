import {mentionParts} from '../../src/lib/mentions';
import {searchSelect} from '../../src/lib/search-select';
import themeCSS from '../../src/lib/theme.css?raw';
import neutralSidebarCSS from '../../src/lib/neutral-sidebar.css?raw';
import {icons} from './icons';
import {findPinAnchor,pinForPoint,selectorForPin} from '../../src/lib/pin-anchor';
import {mountModalAwareHost} from './modal-host';
import {pinPopoverPosition} from './pin-popover';
(()=>{
 const marker='__fieldnote_active';if((window as any)[marker])return;(window as any)[marker]=true;
 const host=document.createElement('div');host.id='fieldnote-extension';host.style.cssText='all:initial;color-scheme:var(--fn-scheme);margin:0;padding:0;border:0;background:transparent;overflow:visible;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
 const shadow=host.attachShadow({mode:'closed'});const style=document.createElement('style');style.textContent=themeCSS+neutralSidebarCSS+` :host::backdrop{background:transparent;pointer-events:none}*{box-sizing:border-box}section{position:fixed;right:20px;top:20px;width:min(350px,calc(100vw - 40px));max-height:calc(100dvh - 40px);overflow:auto;overscroll-behavior:contain;background:var(--fn-surface);border:1px solid var(--fn-border);box-shadow:0 12px 60px #2b121438;border-radius:12px;padding:20px;pointer-events:auto;color:var(--fn-ink);font:13px/1.5 system-ui}
 .drawer{position:fixed;inset:0 0 0 auto;width:min(380px,calc(100vw - 48px));z-index:1;transform:translateX(100%);transition:transform 240ms ease}
 .drawer.left{inset:0 auto 0 0;transform:translateX(-100%)}
 .drawer.open{transform:translateX(0)}
 .feedback-panel{position:absolute;inset:0;width:100%;height:100%;max-height:none;border-radius:0;box-shadow:none}
 .drawer.open .feedback-panel{box-shadow:0 12px 48px #2b121433}
 .launcher{position:absolute;top:35%;right:100%;display:flex;align-items:center;gap:9px;writing-mode:vertical-rl;pointer-events:auto;margin:0;padding:12px 9px;border:2px solid white;border-right:0;border-radius:12px 0 0 12px;font:600 14px system-ui;box-shadow:0 4px 24px #2b121433}
 .drawer.left .launcher{right:auto;left:100%;border:2px solid white;border-left:0;border-radius:0 12px 12px 0}
 @media(prefers-reduced-motion:reduce){.drawer{transition:none}}
 [hidden]{display:none!important}.icon-control{display:inline-grid;place-items:center;width:34px;height:34px;padding:7px}.icon-control svg{display:block;width:20px;height:20px;pointer-events:none}.icon-control:focus-visible{outline:3px solid var(--fn-focus);outline-offset:2px}.launcher svg{display:block;width:22px;height:22px;flex:none;margin:0;pointer-events:none}.launcher:focus-visible{outline:3px solid var(--fn-focus);outline-offset:3px}.popover{right:auto;width:min(340px,calc(100vw - 24px));max-height:none;padding:0;overflow:visible;z-index:2}.popover-content{padding:20px;max-height:calc(100dvh - 26px);overflow:auto;overscroll-behavior:contain;border-radius:inherit}.popover-close{position:absolute;top:-10px;right:-10px;z-index:1;display:grid;place-items:center;width:28px;height:28px;padding:0;margin:0;border:2px solid var(--fn-surface);border-radius:50%;background:var(--fn-accent);color:white;font:22px/1 system-ui;box-shadow:0 2px 8px #2b121438}.popover-close svg{width:18px;height:18px;pointer-events:none}.popover-close:focus-visible{outline:3px solid var(--fn-focus);outline-offset:2px}.breadcrumbs ol{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 0;list-style:none;padding:0;margin:0 0 14px;font-size:12px;color:var(--fn-muted)}.breadcrumbs li{min-width:0;overflow-wrap:anywhere}.breadcrumbs li+li::before{content:"•";padding:0 7px;color:var(--fn-muted)}.breadcrumbs button{display:inline;margin:0;padding:0;background:transparent;color:var(--fn-accent-ink);text-align:left;text-decoration:underline;text-underline-offset:3px;font:inherit}.breadcrumbs [aria-current]{color:var(--fn-ink)}.popover:focus{outline:2px solid var(--fn-focus)}h2{font-size:19px;margin:0 0 8px}p{white-space:pre-wrap;overflow-wrap:anywhere}button{cursor:pointer;background:var(--fn-accent);color:white;border:0;border-radius:6px;padding:8px 10px;margin:4px;font:12px system-ui}input,textarea,select{background:var(--fn-surface);color:var(--fn-ink);color-scheme:var(--fn-scheme);display:block;width:100%;padding:8px;margin:8px 0;border:1px solid var(--fn-border);border-radius:5px;font:13px system-ui}textarea{height:80px}small{display:block;color:var(--fn-muted)}.pin{position:fixed;width:26px;height:26px;border:2px solid white;border-radius:50%;padding:0;margin:0;transform:translate(-50%,-50%);box-shadow:0 2px 7px #0004;pointer-events:auto}.draft-pin,.cursor-pin{display:grid;place-items:center;background:var(--fn-accent);color:white;pointer-events:none!important;z-index:4;font:bold 15px system-ui}.cursor-pin{transform:none}.pin.selected{outline:3px solid var(--fn-accent);outline-offset:3px}.row{display:block;background:var(--fn-soft);color:var(--fn-body);width:100%;text-align:left;margin:8px 0}details{border:1px solid var(--fn-border);border-radius:8px;margin:12px 0;overflow:hidden}summary{padding:12px;cursor:pointer;overflow-wrap:anywhere;font-weight:600;background:var(--fn-canvas)}details.current summary{color:var(--fn-accent-ink);background:var(--fn-soft)}details .row{width:calc(100% - 16px);margin:8px}details>p{padding:0 12px}.mention{color:var(--fn-accent-ink);background:var(--fn-soft);font-weight:600;border-radius:4px;padding:1px 3px;text-decoration:none}.mention:hover{text-decoration:underline}.mention:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}.resolved-toggle{display:inline-flex;align-items:center;gap:8px;margin:10px 0 4px;font-size:12px;color:var(--fn-muted);cursor:pointer;user-select:none}.resolved-toggle input{display:inline-block;width:15px;height:15px;margin:0;padding:0;flex:none;accent-color:var(--fn-accent)}.error{color:var(--fn-error-ink)}`;shadow.append(style);
 const selects=new Map<HTMLSelectElement,ReturnType<typeof searchSelect>>();
 new MutationObserver(()=>{for(const [select,control] of selects){if(!select.isConnected){control.destroy();selects.delete(select);}}}).observe(shadow,{childList:true,subtree:true});
 const panel=document.createElement('section');panel.id='field-notes-panel';panel.className='feedback-panel';panel.setAttribute('role','complementary');panel.setAttribute('aria-label','Field Notes feedback');const drawer=document.createElement('div');drawer.className='drawer';shadow.append(drawer);drawer.append(panel);mountModalAwareHost(host,shadow);
 document.dispatchEvent(new Event('fieldnotes-extension-ready'));
 document.querySelectorAll('script[data-fieldnotes-widget]').forEach(script=>script.remove());
 let projects:{_id:string;name:string}[]=[],projectId='',canCreateProjects=false;
 let pinPage='',activatedPage='',reports:any[]=[],environment='',projectName='',picking=false,pin:any=null,pins:HTMLButtonElement[]=[],visible=true,panelOpen=true,hideBubble=false,temporary=false,showResolved=false,side:'left'|'right'='right';
 const chatIcon='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true" data-slot="icon">  <path stroke-linecap="round" stroke-linejoin="round" d="M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z"/></svg>';
 const closeIcon='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>';
 const launcher=button('',()=>{temporary=false;setPanelOpen(!panelOpen);});launcher.className='launcher';launcher.setAttribute('aria-controls',panel.id);
 drawer.append(launcher);updateLauncher();
 function el<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){const node=document.createElement(tag);node.textContent=text;return node;}
 function button(text:string,action:()=>void){const b=el('button',text);b.onclick=action;return b;}
 function iconButton(label:string,icon:string,action:()=>void){const control=button('',action);control.className='icon-control';control.innerHTML=icon;control.setAttribute('aria-label',label);control.title=label;return control;}
 function error(message:string,target:HTMLElement=panel){const p=el('p',message);p.className='error';target.append(p);}
 async function send(data:any){const result=await chrome.runtime.sendMessage(data);if(result?.error)throw new Error(result.error);return result;}
 function updateLauncher(){launcher.innerHTML=(panelOpen?closeIcon:chatIcon)+'<span>Feedback</span>';launcher.setAttribute('aria-expanded',String(panelOpen));launcher.title=panelOpen?'Close Field Notes sidebar':'Open Field Notes sidebar';launcher.setAttribute('aria-label',launcher.title);panel.inert=!panelOpen;launcher.hidden=hideBubble;drawer.classList.toggle('open',panelOpen);drawer.classList.toggle('left',side==='left'&&!temporary);}
 function setPanelOpen(open:boolean){panelOpen=open;if(!open){stopPicking();closePopover();if(hideBubble)setPinsVisible(false);}updateLauncher();if(!open&&!hideBubble)launcher.focus({preventScroll:true});void send({type:'panel',open}).catch(e=>error(e.message));}
 function setPinsVisible(show:boolean){visible=show;if(!show){closePopover();stopPicking();}const control=panel.querySelector<HTMLButtonElement>('.pins-toggle');if(control){control.innerHTML=show?icons.hidePins:icons.showPins;control.setAttribute('aria-label',show?'Hide pins':'Show pins');control.title=show?'Hide pins':'Show pins';control.setAttribute('aria-pressed',String(show));}renderPins();}
 function hide(){setPinsVisible(false);}
 function positionSide(value:string){side=value==='left'?'left':'right';drawer.classList.toggle('left',side==='left'&&!temporary);}

 function base(){closePopover();panel.replaceChildren();const pinsControl=iconButton(visible?'Hide pins':'Show pins',visible?icons.hidePins:icons.showPins,()=>{setPinsVisible(!visible);void send({type:'visibility',visible}).catch(e=>error(e.message));});pinsControl.classList.add('pins-toggle');pinsControl.setAttribute('aria-pressed',String(visible));panel.append(pinsControl,iconButton('Settings',icons.settings,()=>void send({type:'open-settings'}).catch(e=>error(e.message))),el('h2','◈ '+projectName),el('small',environment));}
 const cursorPin=el('div','+');cursorPin.className='pin cursor-pin';cursorPin.setAttribute('aria-hidden','true');
 const draftMarker=el('div','+');draftMarker.className='pin draft-pin';draftMarker.setAttribute('aria-hidden','true');
 function stopPicking(){picking=false;cursorPin.remove();}
 function startPicking(){
  closePopover();draftMarker.remove();visible=true;panelOpen=true;updateLauncher();picking=true;renderPins();
  panel.replaceChildren(el('h2','Place a pin'),el('p','Click an element to leave feedback. Press Esc to cancel.'),button('Cancel',()=>{stopPicking();list();}));
  void send({type:'visibility',visible:true}).catch(()=>{});
 }
 function positionDraft(){
  if(!draftMarker.isConnected)return;
  draftMarker.hidden=!visible||location.href.split('#')[0]!==pinPage.split('#')[0];
  const target=pin&&anchor({pin});if(!target){draftMarker.style.display='none';return;}
  const rect=target.getBoundingClientRect();draftMarker.style.display='grid';draftMarker.style.left=(rect.left+rect.width*pin.x)+'px';draftMarker.style.top=(rect.top+rect.height*pin.y)+'px';
 }
 document.addEventListener('pointermove',event=>{
  if(!picking)return;
  if(event.composedPath().includes(host)){cursorPin.remove();return;}
  shadow.append(cursorPin);cursorPin.style.left=Math.max(0,Math.min(innerWidth-28,event.clientX+14))+'px';cursorPin.style.top=Math.max(0,Math.min(innerHeight-28,event.clientY+14))+'px';
 },true);
 document.addEventListener('pointerleave',()=>cursorPin.remove());window.addEventListener('blur',()=>cursorPin.remove());
 function anchor(report:any):Element|null{try{if(report.page&&new URL(report.page).href.split('#')[0]!==location.href.split('#')[0])return null;return report.pin?findPinAnchor(document,report.pin,host):null;}catch{return null;}}
 function visibleReports(){return showResolved?reports:reports.filter(report=>report.status!=='resolved');}
 function renderPins(){positionDraft();pins.forEach(p=>p.remove());pins=[];if(!visible||picking)return;const here=new URL(location.href);here.hash='';if(here.href!==activatedPage){closePopover();return;}visibleReports().filter(report=>new URL(report.page).href.split('#')[0]===activatedPage).forEach((report)=>{const target=anchor(report);if(!target)return;const rect=target.getBoundingClientRect();const b=button(String(report.feedbackNumber??'–'),()=>void detail(report._id,true));b.className='pin';b.classList.toggle('selected',report._id===popoverId);b.dataset.reportId=report._id;b.setAttribute('aria-label','Open feedback: '+report.title);b.title=report.title;b.style.left=(rect.left+rect.width*report.pin.x)+'px';b.style.top=(rect.top+rect.height*report.pin.y)+'px';shadow.append(b);pins.push(b);});positionPopover();}
 function list(){
  stopPicking();draftMarker.remove();base();panel.append(button('Pin feedback',startPicking),el('small','Shortcut: Ctrl+Shift+Y / ⌘+Shift+Y. Esc cancels.'));
  const resolvedCount=reports.filter(report=>report.status==='resolved').length;
  if(resolvedCount){
   const toggle=el('label');toggle.className='resolved-toggle';
   const checkbox=el('input');checkbox.type='checkbox';checkbox.checked=showResolved;
   checkbox.onchange=()=>{showResolved=checkbox.checked;list();};
   toggle.append(checkbox,document.createTextNode(`Show resolved (${resolvedCount})`));
   panel.append(toggle);
  }
  const groups=new Map<string,any[]>([[activatedPage,[]]]);
  for(const report of visibleReports()){const page=new URL(report.page).href.split('#')[0];if(!groups.has(page))groups.set(page,[]);groups.get(page)!.push(report);}
  for(const [page,items] of groups){
   const group=el('details');group.open=page===activatedPage;group.classList.toggle('current',group.open);group.dataset.page=page;
   const url=new URL(page);group.append(el('summary',`${url.pathname}${url.search} · ${items.length}${group.open?' · Current page':''}`));
   for(const report of items){const b=button(report.title+' · '+report.status.replace('_',' ')+(report.environment?' · '+report.environment:'')+(page===activatedPage&&!anchor(report)?' · Unanchored':''),()=>void goToPin(report).catch(e=>error(e.message)));b.className='row';group.append(b);}
   if(!items.length){
    const pageHasResolved=reports.some(report=>report.status==='resolved'&&new URL(report.page).href.split('#')[0]===page);
    group.append(el('p',pageHasResolved&&!showResolved?'All feedback on this page is resolved.':'No feedback on this page yet.'));
   }
   panel.append(group);
  }
  renderPins();
 }
 async function goToPin(report:any){
  if(new URL(report.page).href.split('#')[0]!==activatedPage){await send({type:'navigate',id:report._id});return;}
  const target=anchor(report);
  if(!target){await detail(report._id);return;}
  stopPicking();
  // Bring the element into view in both the page and any nested scroll areas.
  target.scrollIntoView({behavior:'instant',block:'center',inline:'center'});
  renderPins();
  await detail(report._id,true);
 }
 async function refresh(){const data=await send({type:'refresh'});activatedPage=new URL(data.page).href.split('#')[0];reports=data.reports;environment=data.environment;projectName=data.projectName;projectId=data.projectId;projects=data.projects;canCreateProjects=data.canCreateProjects;positionSide(data.side);list();}
 function form(){base();shadow.append(draftMarker);positionDraft();panel.append(el('small','Pin selected. Screenshot captures the current viewport.'));
  const projectLabel=el('label','Project'),projectSelect=el('select');projectSelect.setAttribute('aria-label','Project');
  function projectOptions(selected:string){projectSelect.replaceChildren();for(const project of projects){const option=el('option',project.name);option.value=project._id;projectSelect.append(option);}if(canCreateProjects){const option=el('option','+ Create a new project');option.value='__new__';projectSelect.append(option);}projectSelect.value=selected;}
  projectOptions(projectId);projectLabel.append(projectSelect);panel.append(projectLabel);const projectControl=searchSelect(projectSelect);selects.set(projectSelect,projectControl);
  const newProject=el('div');newProject.hidden=true;const nameLabel=el('label','New project name'),name=el('input');name.maxLength=100;name.value=new URL(pinPage).hostname;nameLabel.append(name);
  const createProject=button('Create project',()=>void(async()=>{if(!name.value.trim()){error('Enter a project name');return;}createProject.disabled=true;submit.disabled=true;try{const project=await send({type:'create-project',expectedPage:pinPage,name:name.value});projects=[...projects,project];projectOptions(project._id);projectControl.update();newProject.hidden=true;}catch(e){error((e as Error).message);}finally{createProject.disabled=false;submit.disabled=projectSelect.value==='__new__';}})());
  newProject.append(nameLabel,el('small','Website: '+new URL(pinPage).origin),createProject);panel.append(newProject);
  projectSelect.onchange=()=>{newProject.hidden=projectSelect.value!=='__new__';submit.disabled=!newProject.hidden;if(!newProject.hidden)name.focus();};
  const title=el('input');title.placeholder='What needs attention?';title.maxLength=200;const description=el('textarea');description.placeholder='Describe what happened';description.maxLength=10000;const submit=button('Capture & submit',()=>void(async()=>{
  if(!title.value.trim()){error('A title is required');return;}
  submit.disabled=true;
  try{
   const target=pin&&anchor({pin});if(!target)throw new Error('The pinned element is no longer available. Place a new pin.');
   target.scrollIntoView({behavior:'instant',block:'center',inline:'center'});positionDraft();
   // Keep the image clean; the dashboard renders its marker separately.
   host.style.visibility='hidden';
   await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
   const currentTarget=anchor({pin});if(!currentTarget)throw new Error('The pinned element moved. Place a new pin.');
   const rect=currentTarget.getBoundingClientRect();
   const screenshotPin={x:(rect.left+rect.width*pin.x)/innerWidth,y:(rect.top+rect.height*pin.y)/innerHeight};
   if(screenshotPin.x<0||screenshotPin.x>1||screenshotPin.y<0||screenshotPin.y>1)throw new Error('Scroll the selected pin into view before capturing.');
   await send({type:'create',projectId:projectSelect.value,expectedPage:pinPage,title:title.value,description:description.value,pin,screenshotPin,viewport:{width:innerWidth,height:innerHeight}});await refresh();
  }catch(e){error((e as Error).message);}finally{draftMarker.style.visibility='';host.style.visibility='visible';submit.disabled=false;}
 })());panel.append(title,description,submit,button('Cancel',list));title.focus();}

 let popover:HTMLElement|null=null,popoverId='',detailRequest=0;
 function closePopover(returnFocus=false){const id=popoverId;popover?.remove();popover=null;popoverId='';detailRequest++;pins.forEach(p=>p.classList.remove('selected'));if(id&&!showResolved&&reports.some(r=>r._id===id&&r.status==='resolved'))renderPins();if(returnFocus)pins.find(p=>p.dataset.reportId===id)?.focus();}
 function positionPopover(){
  if(!popover)return;
  const report=reports.find(r=>r._id===popoverId),target=report&&anchor(report);
  if(!target){closePopover();return;}
  const rect=target.getBoundingClientRect(),x=rect.left+rect.width*report.pin.x,y=rect.top+rect.height*report.pin.y;
  if(x<0||x>innerWidth||y<0||y>innerHeight){popover.style.visibility='hidden';return;}
  popover.style.visibility='visible';const box=popover.getBoundingClientRect();
  const position=pinPopoverPosition(x,y,box.width,box.height,innerWidth,innerHeight);
  popover.style.left=position.left+'px';popover.style.top=position.top+'px';
 }
 function breadcrumbs(report:{title:string;page:string}){
  const nav=el('nav');nav.className='breadcrumbs';nav.setAttribute('aria-label','Feedback breadcrumb');
  const trail=el('ol'),all=el('li'),page=el('li'),current=el('li');
  all.append(button('All feedback',()=>{list();setPanelOpen(true);}));
  const url=new URL(report.page);url.hash='';
  page.append(button(url.pathname+url.search,()=>{
   list();setPanelOpen(true);
   const group=Array.from(panel.querySelectorAll<HTMLDetailsElement>('details')).find(item=>item.dataset.page===url.href);
   if(group){group.open=true;group.querySelector('summary')?.focus();group.scrollIntoView({block:'nearest'});}
  }));
  current.textContent=report.title;current.setAttribute('aria-current','page');trail.append(all,page,current);nav.append(trail);return nav;
 }
 async function detail(id:string,nearPin=false){
  closePopover();const request=++detailRequest;let destination:HTMLElement;
  if(nearPin){
   stopPicking();popover=el('section');popover.className='popover';popover.setAttribute('role','dialog');popover.setAttribute('aria-label','Pinned feedback');popover.tabIndex=-1;popoverId=id;
   destination=el('div');destination.className='popover-content';
   const close=button('',()=>closePopover(true));close.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>';close.className='popover-close';close.setAttribute('aria-label','Close feedback');close.title='Close feedback';
   destination.append(el('p','Loading feedback…'));popover.append(close,destination);shadow.append(popover);renderPins();popover.focus({preventScroll:true});
  }else{base();destination=panel;}
  // base() closes any old card, so capture the request after choosing the surface.
  const currentRequest=nearPin?request:++detailRequest;
  const current=()=>currentRequest===detailRequest&&destination.isConnected;
  try{
   const data=await send({type:'detail',id});if(!current())return;
   destination.replaceChildren(breadcrumbs(data.report),el('h2',data.report.title),el('p',data.report.description));
   if(!nearPin&&!anchor(data.report))destination.append(el('small',data.report.pin?'The pinned element could not be found on this page.':'This feedback has no pin on the page.'));
   const status=el('select');status.setAttribute('aria-label','Feedback status');
   for(const value of ['open','in_progress','resolved']){const option=el('option',value.replace('_',' '));option.value=value;status.append(option);}status.value=data.report.status;
   status.onchange=()=>void send({type:'status',id,status:status.value}).then(()=>{const report=reports.find(r=>r._id===id);if(report)report.status=status.value;if(!nearPin)renderPins();}).catch(e=>{if(current())error(e.message,destination);});destination.append(status,el('h3','Comments'));selects.set(status,searchSelect(status));
   for(const comment of data.comments){const paragraph=el('p');for(const part of mentionParts(comment.body,comment.mentions||[])){if(part.userId&&data.profileBase){const link=el('a',part.text);link.href=data.profileBase+part.userId;link.target='_blank';link.rel='noreferrer';link.className='mention';paragraph.append(link);}else paragraph.append(document.createTextNode(part.text));}destination.append(paragraph);}
   if(!data.comments.length)destination.append(el('p','No comments yet.'));
   const input=el('textarea');input.placeholder='Add a comment';input.setAttribute('aria-label','Add a comment');input.maxLength=5000;
   const suggestions=el('div');suggestions.setAttribute('aria-label','Mention suggestions');
   input.addEventListener('input',()=>{
    suggestions.replaceChildren();const before=input.value.slice(0,input.selectionStart),match=/(?:^|\s)@([^\s]*)$/.exec(before);if(!match)return;
    for(const person of (data.mentionable||[]).filter((p:{username?:string;firstName?:string;lastName?:string})=>[p.username,p.firstName,p.lastName].some(value=>value?.toLowerCase().startsWith(match[1].toLowerCase()))).slice(0,6)){
     suggestions.append(button('@'+person.username,()=>{const end=input.selectionStart,start=end-match[1].length-1;input.setRangeText('@'+person.username+' ',start,end,'end');suggestions.replaceChildren();input.focus();}));
    }
   });
   const post=button('Post comment',()=>{if(!input.value.trim())return;post.disabled=true;void send({type:'comment',id,body:input.value}).then(()=>{if(current())return detail(id,nearPin);}).catch(e=>{if(current()){error(e.message,destination);post.disabled=false;}});});destination.append(input,suggestions,el('small','Type @ to tag a project participant.'),post);
   if(nearPin)positionPopover();
  }catch(e){if(current()){error((e as Error).message,destination);if(nearPin)positionPopover();}}
 }
 document.addEventListener('keydown',event=>{if(shadow.querySelector('.fn-select-menu:not([hidden])'))return;if(event.key==='Escape'&&picking){event.preventDefault();stopPicking();list();return;}if(event.key==='Escape'&&popover){event.preventDefault();closePopover(true);return;}if(event.key==='Escape'&&panelOpen){event.preventDefault();setPanelOpen(false);}},true);
 document.addEventListener('click',event=>{if(popover&&!event.composedPath().includes(host))closePopover();},true);
 document.addEventListener('click',event=>{if(!picking||event.composedPath().includes(host))return;event.preventDefault();event.stopImmediatePropagation();const target=event.target;if(!(target instanceof Element))return;const rect=target.getBoundingClientRect();if(rect.width<=0||rect.height<=0)return;const selector=selectorForPin(target);if(document.querySelectorAll(selector).length!==1){error('Cannot anchor uniquely. Choose another element.');return;}pinPage=location.href;pin=pinForPoint(target,selector,rect,event.clientX,event.clientY);stopPicking();form();},true);
 let scheduled=false;const reposition=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;renderPins();});};window.addEventListener('scroll',reposition,true);window.addEventListener('resize',reposition);
 new MutationObserver(reposition).observe(document.body,{subtree:true,childList:true,characterData:true});setInterval(reposition,1000);
 chrome.runtime.onMessage.addListener((message,_sender,respond)=>{if(message.type==='theme'){host.dataset.theme=message.theme==='light'||message.theme==='dark'?message.theme:'system';return;}if(message.type==='bubble-preference'){hideBubble=message.hideBubble===true;updateLauncher();return;}if(message.type==='dismiss'){panelOpen=false;stopPicking();closePopover();hide();updateLauncher();host.style.display='none';return;}if(message.type==='close-panel'){const closed=host.isConnected&&host.style.display!=='none'&&panelOpen&&!panel.hidden;if(closed)setPanelOpen(false);respond({closed});return;}if(message.type==='begin-pin'){startPicking();return;}if(message.type==='hide'){hide();return;}if(message.type==='show'){host.dataset.theme=message.theme==='light'||message.theme==='dark'?message.theme:'system';hideBubble=message.hideBubble===true;temporary=message.temporary===true;activatedPage=new URL(message.page).href.split('#')[0];reports=message.reports;environment=message.environment;projectName=message.projectName;projectId=message.projectId;projects=message.projects||[];canCreateProjects=message.canCreateProjects===true;positionSide(message.side);visible=message.pinsVisible!==false;panelOpen=message.panelOpen!==false;showResolved=!!(message.focusReport&&reports.find(r=>r._id===message.focusReport)?.status==='resolved');stopPicking();host.style.display='block';updateLauncher();list();if(message.focusReport){const report=reports.find(r=>r._id===message.focusReport);if(report)void goToPin(report).catch(e=>error(e.message));}}});
})();
