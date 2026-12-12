import {mentionParts} from '../../src/lib/mentions';
import {searchSelect} from '../../src/lib/search-select';
import themeCSS from '../../src/lib/theme.css?raw';
import neutralSidebarCSS from '../../src/lib/neutral-sidebar.css?raw';
import brandGlyph from '../../src/lib/pindrop.svg?raw';
import workspaceCSS from '../../src/lib/app/workspace.css?raw';
import statusCSS from '../../src/lib/app/status-tag.css?raw';
import {statusLabels} from '../../src/lib/app/feedback';
import extensionCSS from './extension.css?raw';
import contentCSS from './content.css?raw';
import rubik from '@fontsource-variable/rubik/files/rubik-latin-wght-normal.woff2?inline';
import {icons} from './icons';
import {findPinAnchor,pinForPoint,selectorForPin} from '../../src/lib/pin-anchor';
import {mountModalAwareHost} from './modal-host';
import {pinPopoverPosition} from './pin-popover';
(()=>{
 const marker='__fieldnote_active';if((window as any)[marker])return;(window as any)[marker]=true;
 const host=document.createElement('div');host.id='fieldnote-extension';host.style.cssText='all:initial;color-scheme:var(--fn-scheme);margin:0;padding:0;border:0;background:transparent;overflow:visible;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
 const shadow=host.attachShadow({mode:'closed'});
 const style=document.createElement('style');
 style.textContent=[themeCSS,neutralSidebarCSS,workspaceCSS,statusCSS,extensionCSS,contentCSS].join('\n');
 shadow.append(style);
 // Chrome does not register @font-face rules in a shadow tree. Keep the
 // bundled face separate from fonts in the host site's own styles.
 const font=new FontFace('Pindrop Rubik','url('+rubik+')',{weight:'300 900'});
 document.fonts.add(font);
 const selects=new Map<HTMLSelectElement,ReturnType<typeof searchSelect>>();
 new MutationObserver(()=>{for(const [select,control] of selects){if(!select.isConnected){control.destroy();selects.delete(select);}}}).observe(shadow,{childList:true,subtree:true});
 const panel=document.createElement('section');panel.id='field-notes-panel';panel.className='dashboard feedback-panel';panel.setAttribute('role','complementary');panel.setAttribute('aria-label','pindrop feedback');const drawer=document.createElement('div');drawer.className='drawer';shadow.append(drawer);drawer.append(panel);mountModalAwareHost(host,shadow);
 document.dispatchEvent(new Event('fieldnotes-extension-ready'));
 document.querySelectorAll('script[data-fieldnotes-widget]').forEach(script=>script.remove());
 let projects:{_id:string;name:string}[]=[],projectId='',canCreateProjects=false;
 let pinPage='',activatedPage='',reports:any[]=[],environment='',projectName='',picking=false,pin:any=null,pins:HTMLButtonElement[]=[],visible=true,panelOpen=true,hideBubble=false,temporary=false,showResolved=false,side:'left'|'right'='right';
 const closeIcon='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>';
 const launcher=button('',()=>{temporary=false;setPanelOpen(!panelOpen);});launcher.className='launcher';launcher.setAttribute('aria-controls',panel.id);
 drawer.append(launcher);updateLauncher();
 function el<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){const node=document.createElement(tag);node.textContent=text;return node;}
 function button(text:string,action:()=>void){const b=el('button',text);b.onclick=action;return b;}
 function iconButton(label:string,icon:string,action:()=>void){const control=button('',action);control.className='icon-control';control.innerHTML=icon;control.setAttribute('aria-label',label);control.title=label;return control;}
 function error(message:string,target:HTMLElement=panel){const p=el('p',message);p.className='error';target.append(p);}
 async function send(data:any){const result=await chrome.runtime.sendMessage(data);if(result?.error)throw new Error(result.error);return result;}
 function updateLauncher(){launcher.innerHTML=(panelOpen?closeIcon:brandGlyph)+'<span>Feedback</span>';launcher.setAttribute('aria-expanded',String(panelOpen));launcher.title=panelOpen?'Close pindrop sidebar':'Open pindrop sidebar';launcher.setAttribute('aria-label',launcher.title);panel.inert=!panelOpen;launcher.hidden=hideBubble;drawer.classList.toggle('open',panelOpen);drawer.classList.toggle('left',side==='left'&&!temporary);}
 function setPanelOpen(open:boolean){panelOpen=open;if(!open){stopPicking();closePopover();if(hideBubble)setPinsVisible(false);}updateLauncher();if(!open&&!hideBubble)launcher.focus({preventScroll:true});void send({type:'panel',open}).catch(e=>error(e.message));}
 function setPinsVisible(show:boolean){visible=show;if(!show){closePopover();stopPicking();}const control=panel.querySelector<HTMLButtonElement>('.pins-toggle');if(control){control.innerHTML=show?icons.hidePins:icons.showPins;control.setAttribute('aria-label',show?'Hide pins':'Show pins');control.title=show?'Hide pins':'Show pins';control.setAttribute('aria-pressed',String(show));}renderPins();}
 function hide(){setPinsVisible(false);}
 function positionSide(value:string){side=value==='left'?'left':'right';drawer.classList.toggle('left',side==='left'&&!temporary);}

 function panelHeader(){
  const header=el('header');header.className='extension-header';
  const brand=el('div');brand.className='extension-brand';brand.innerHTML=brandGlyph;
  brand.append('pindrop');
  const pinsControl=iconButton(visible?'Hide pins':'Show pins',visible?icons.hidePins:icons.showPins,()=>{
   setPinsVisible(!visible);
   void send({type:'visibility',visible}).catch(e=>error(e.message));
  });
  pinsControl.classList.add('pins-toggle');pinsControl.setAttribute('aria-pressed',String(visible));
  header.append(brand,pinsControl,iconButton('Settings',icons.settings,()=>void send({type:'open-settings'}).catch(e=>error(e.message))));
  if(hideBubble)header.append(iconButton('Close sidebar',closeIcon,()=>setPanelOpen(false)));
  return header;
 }
 function base(){
  closePopover();
  panel.replaceChildren(panelHeader(),el('h2',projectName),el('small',environment));
 }
 function cancelButton(action:()=>void){
  const cancel=button('Cancel',action);cancel.className='secondary';return cancel;
 }
 const cursorPin=el('div','+');cursorPin.className='pin cursor-pin';cursorPin.setAttribute('aria-hidden','true');
 const draftMarker=el('div','+');draftMarker.className='pin draft-pin';draftMarker.setAttribute('aria-hidden','true');
 function stopPicking(){picking=false;cursorPin.remove();}
 function startPicking(){
  closePopover();draftMarker.remove();visible=true;panelOpen=true;updateLauncher();picking=true;renderPins();
  panel.replaceChildren(panelHeader(),el('h2','Place a pin'),el('p','Click an element to leave feedback. Press Esc to cancel.'),cancelButton(list));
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
  stopPicking();draftMarker.remove();base();
  const capture=button('Pin feedback',startPicking);capture.className='capture';
  panel.append(capture,el('small','Shortcut: Ctrl+Shift+Y / ⌘+Shift+Y. Esc cancels.'));
  const resolvedCount=reports.filter(report=>report.status==='resolved').length;
  if(resolvedCount){
   const toggle=el('label');toggle.className='toggle resolved-toggle';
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
   for(const report of items){
    const row=button(report.title,()=>void goToPin(report).catch(e=>error(e.message)));
    row.className='row';
    const meta=el('small');
    const tag=el('span',statusLabels[report.status]||report.status);
    tag.className='status-tag';tag.dataset.status=report.status;
    meta.append(tag);
    if(report.environment)meta.append(el('span',report.environment));
    if(page===activatedPage&&!anchor(report))meta.append(el('span','Unanchored'));
    row.append(meta);group.append(row);
   }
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
 })());
  const titleLabel=el('label','Title'),detailsLabel=el('label','Details'),actions=el('div');
  titleLabel.append(title);detailsLabel.append(description);
  actions.className='form-actions';actions.append(submit,cancelButton(list));
  panel.append(titleLabel,detailsLabel,actions);title.focus();
 }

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
   stopPicking();popover=el('section');popover.className='dashboard popover';popover.setAttribute('role','dialog');popover.setAttribute('aria-label','Pinned feedback');popover.tabIndex=-1;popoverId=id;
   destination=el('div');destination.className='popover-content';
   const close=button('',()=>closePopover(true));close.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>';close.className='popover-close';close.setAttribute('aria-label','Close feedback');close.title='Close feedback';
   destination.append(el('p','Loading feedback…'));popover.append(close,destination);shadow.append(popover);renderPins();popover.focus({preventScroll:true});
  }else{base();destination=panel;}
  // base() closes any old card, so capture the request after choosing the surface.
  const currentRequest=nearPin?request:++detailRequest;
  const current=()=>currentRequest===detailRequest&&destination.isConnected;
  try{
   const data=await send({type:'detail',id});if(!current())return;
   destination.replaceChildren(...(nearPin?[]:[panelHeader()]),breadcrumbs(data.report),el('h2',data.report.title),el('p',data.report.description));
   if(!nearPin&&!anchor(data.report))destination.append(el('small',data.report.pin?'The pinned element could not be found on this page.':'This feedback has no pin on the page.'));
   const status=el('select');status.setAttribute('aria-label','Feedback status');
   for(const [value,label] of Object.entries(statusLabels)){const option=el('option',label);option.value=value;status.append(option);}status.value=data.report.status;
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
