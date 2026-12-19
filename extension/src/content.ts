import {mentionMenu} from '../../src/lib/mention-menu';
import {pinBounds,scrollToPin,selectArea,positionMarker,viewportPin,type PinPosition} from '../../src/lib/pin-selection';
import {readIssueLocation} from '../../src/lib/issue-location';
import {pinToolbar} from './pin-toolbar';
import toolbarCSS from './pin-toolbar.css?raw';
import {renderComment} from '../../src/lib/comment-markdown';
import {COMMENT_REACTIONS,reactionUserIds,toggleReactionLocally,type CommentReactions} from '../../src/lib/reactions';
import markdownCSS from '../../src/lib/comment-markdown.css?raw';
import {searchSelect} from '../../src/lib/search-select';
import themeCSS from '../../src/lib/theme.css?raw';
import workspaceCSS from '../../src/lib/app/workspace.css?raw';
import {pendingApproverIds,resolveBlockReason,statusLabels} from '../../src/lib/app/feedback';
import extensionCSS from './extension.css?raw';
import contentCSS from './content.css?raw';
import rubik from '@fontsource-variable/rubik/files/rubik-latin-wght-normal.woff2?inline';
import {findPinAnchor,pinForPosition,selectorForPin} from '../../src/lib/pin-anchor';
import {mountModalAwareHost} from './modal-host';
import {pinPopoverPosition} from './pin-popover';
(()=>{
 const marker='__fieldnote_active';if((window as any)[marker])return;(window as any)[marker]=true;
 const host=document.createElement('div');host.id='fieldnote-extension';host.style.cssText='all:initial;color-scheme:var(--fn-scheme);margin:0;padding:0;border:0;background:transparent;overflow:visible;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
 const shadow=host.attachShadow({mode:'closed'});
 const style=document.createElement('style');
 style.textContent=[themeCSS,workspaceCSS,extensionCSS,contentCSS,toolbarCSS,markdownCSS].join('\n');
 shadow.append(style);
 // Chrome does not register @font-face rules in a shadow tree. Keep the
 // bundled face separate from fonts in the host site's own styles.
 const font=new FontFace('Pindrop Rubik','url('+rubik+')',{weight:'300 900'});
 document.fonts.add(font);
 const selects=new Map<HTMLSelectElement,ReturnType<typeof searchSelect>>();
 new MutationObserver(()=>{for(const [select,control] of selects){if(!select.isConnected){control.destroy();selects.delete(select);}}}).observe(shadow,{childList:true,subtree:true});
 const composer=el('section');composer.className='dashboard popover composer';
 composer.setAttribute('role','dialog');composer.setAttribute('aria-label','New feedback');
 let unmount:(()=>void)|undefined;
 const {toolbar,drop,togglePins,hint}=pinToolbar({
  drop:()=>void pinAction('drop'),toggle:()=>void pinAction('toggle'),
  settings:()=>void send({type:'open-settings'}),close:closeToolbar
 });
 // Project choices and hints change the toolbar height independently of the composer.
 const toolbarSize=new ResizeObserver(()=>{
  if(toolbar.isConnected)host.style.setProperty('--toolbar-bottom',toolbar.getBoundingClientRect().bottom+8+'px');
 });
 const viewProject=el('select');
 viewProject.setAttribute('aria-label','View pins for project');
 toolbar.insertBefore(viewProject,hint);
 viewProject.onchange=async()=>{
  const session=toolbarSession;
  pending='project';updateToolbar();
  try{
   const data=await send({type:'view-project',projectId:viewProject.value});
   if(session!==toolbarSession||currentPage()!==activatedPage||currentPage()!==new URL(data.page).href.split('#')[0])return;
   applyPage(data);visible=true;reset();locateLinkedPin();
  }catch(cause){
   if(session===toolbarSession&&currentPage()===activatedPage)error((cause as Error).message);
  }finally{
   if(session===toolbarSession){
    pending=null;
    viewProject.value=projectId;
    updateToolbar();
    selects.get(viewProject)?.update();
   }
  }
 };
 let pending:'drop'|'toggle'|'project'|null=null;
 let toolbarSession=0;
 function currentPage(){return location.href.split('#')[0];}
 function updateToolbar(){
  const showing=activatedPage===currentPage()&&visible;
  drop.textContent=picking?'Cancel':pending==='drop'?'Loading…':'Drop pin';
  togglePins.textContent=pending==='toggle'?'Loading…':showing?'Hide pins':'Show pins';
  viewProject.hidden=activatedPage!==currentPage()||projects.length<2;
  viewProject.disabled=!!pending||picking||composer.isConnected;
  drop.disabled=!!pending||composer.isConnected;
  togglePins.disabled=!!pending||picking||composer.isConnected;
  hint.textContent=picking?'Click to drop a pin or drag to select an area.':'';
 }
 async function pinAction(action:'drop'|'toggle'){
  if(picking){reset();return;}
  const session=toolbarSession,page=currentPage();
  const show=activatedPage!==page||!visible;
  pending=action;updateToolbar();
  let failure='';
  try{
   if(activatedPage!==page)await send({type:'prepare-pins',page});
   if(session!==toolbarSession)return;
   if(activatedPage!==page||currentPage()!==page)throw new Error('The page changed. Try again.');
   if(action==='drop'){startPicking();return;}
   if(visible!==show){
    const fresh=show?await send({type:'refresh'}):null;
    if(session!==toolbarSession||activatedPage!==page||currentPage()!==page)return;
    await send({type:'visibility',visible:show});
    if(session!==toolbarSession||activatedPage!==page||currentPage()!==page)return;
    if(fresh)applyPage(fresh);
    visible=show;
    if(!show)closePopover();
    renderPins();
   }
  }catch(cause){failure=(cause as Error).message;}
  finally{
   if(session===toolbarSession){
    pending=null;updateToolbar();
    if(failure)hint.textContent=failure;
   }
  }
 }

 function mountHost(){
  unmount??=mountModalAwareHost(host,shadow);
 }
 function closeToolbar(){
  toolbarSession++;pending=null;
  viewProject.value=projectId;
  if(picking)reset();
  toolbarSize.disconnect();toolbar.remove();
  if(!activatedPage){unmount?.();unmount=undefined;host.remove();}
 }
 function toggleToolbar(){
  if(toolbar.isConnected){closeToolbar();return;}
  mountHost();shadow.append(toolbar);updateToolbar();
  if(!selects.has(viewProject))selects.set(viewProject,searchSelect(viewProject));
  toolbarSize.observe(toolbar);
 }
 let projects:{_id:string;name:string}[]=[],projectId='',canCreateProjects=false;
 let pinPage='',activatedPage='',reports:any[]=[],picking=false,pin:any=null,pins=new Map<string,HTMLButtonElement>(),visible=true,showResolved=false;
 function el<K extends keyof HTMLElementTagNameMap>(tag:K,text=''){const node=document.createElement(tag);node.textContent=text;return node;}
 function button(text:string,action:()=>void){const b=el('button',text);b.onclick=action;return b;}
 function error(message:string,target:HTMLElement=composer){target.querySelector(':scope > .error')?.remove();const p=el('p',message);p.className='error';target.append(p);if(target===composer&&!composer.isConnected){composer.append(cancelButton(reset));shadow.append(composer);}}
 async function send(data:any){const result=await chrome.runtime.sendMessage(data);if(result?.error)throw new Error(result.error);return result;}
 function reset(){
  readDraft=undefined;
  stopPicking();closePopover();draftMarker.remove();composer.remove();composer.replaceChildren();renderPins();updateToolbar();
 }
 function cancelButton(action:()=>void){
  const cancel=button('Cancel',action);cancel.className='secondary';return cancel;
 }
 const cursorPin=el('div','+');cursorPin.className='pin cursor-pin';cursorPin.setAttribute('aria-hidden','true');
 const draftMarker=el('div','+');draftMarker.className='pin draft-pin';draftMarker.setAttribute('aria-hidden','true');
 const accent='var(--fn-accent)';
 const selection=selectArea(document,shadow,()=>picking,place,accent);
 function stopPicking(){selection.cancel();picking=false;cursorPin.remove();}
 function startPicking(){
  reset();picking=true;renderPins();updateToolbar();
 }
 function positionDraft(){
  if(!draftMarker.isConnected)return;
  draftMarker.hidden=location.href.split('#')[0]!==pinPage.split('#')[0];
  const target=pin&&anchor({pin});if(!target){draftMarker.style.display='none';return;}
  const rect=pinBounds(target,pin);draftMarker.style.display='grid';positionMarker(draftMarker,rect,pin,accent);
 }
 document.addEventListener('pointermove',event=>{
  if(!picking)return;
  if(event.composedPath().includes(host)){cursorPin.remove();return;}
  shadow.append(cursorPin);cursorPin.style.left=Math.max(0,Math.min(innerWidth-28,event.clientX+14))+'px';cursorPin.style.top=Math.max(0,Math.min(innerHeight-28,event.clientY+14))+'px';
 },true);
 document.addEventListener('pointerleave',()=>cursorPin.remove());window.addEventListener('blur',()=>cursorPin.remove());
 function anchor(report:any):Element|null{try{if(report.page&&new URL(report.page).href.split('#')[0]!==location.href.split('#')[0])return null;return report.pin?findPinAnchor(document,report.pin,host):null;}catch{return null;}}
 function visibleReports(){return showResolved?reports:reports.filter(report=>report.status!=='resolved');}
 function renderPins(){
  positionDraft();
  const here=currentPage()===activatedPage;
  if(!here&&popover)closePopover();
  const shown=new Set<string>();
  if(here&&visible&&!picking&&!composer.isConnected){
   for(const report of visibleReports()){
    const target=anchor(report);if(!target)continue;
    const id=report._id,label=String(report.feedbackNumber??'–');
    shown.add(id);
    let marker=pins.get(id);
    if(!marker){
     marker=button(label,()=>void detail(id,true));
     marker.className='pin';marker.dataset.reportId=id;
     pins.set(id,marker);shadow.append(marker);
    }
    if(marker.firstChild?.nodeValue!==label)marker.textContent=label;
    marker.classList.toggle('selected',id===popoverId);
    if(marker.title!==report.title){
     marker.title=report.title;
     marker.setAttribute('aria-label','Open feedback: '+report.title);
    }
    positionMarker(marker,pinBounds(target,report.pin),report.pin,accent);
   }
  }
  for(const [id,marker] of pins){
   if(!shown.has(id)){marker.remove();pins.delete(id);}
  }
  positionPopover();
 }
 async function goToPin(report:any){
  if(new URL(report.page).href.split('#')[0]!==activatedPage){await send({type:'navigate',id:report._id});return;}
  const target=anchor(report);
  if(!target){await detail(report._id);return;}
  stopPicking();
  // Bring the element into view in both the page and any nested scroll areas.
  scrollToPin(target,report.pin);
  renderPins();
  await detail(report._id,true);
 }
 async function refresh(){const data=await send({type:'refresh'});applyPage(data);reset();}
 async function capturePin(position:PinPosition & {selector:string},request:{type:'update-screenshot';id:string}|{type:'create';projectId:string;expectedPage:string;title:string;description:string}){
  const target=anchor({pin:position});
  if(!target)throw new Error('The pinned element is no longer available.');
  if(!position.width||position.scrollContent||pinBounds(target,position).clipped)scrollToPin(target,position);
  if(request.type==='create')positionDraft();
  host.style.visibility='hidden';
  try{
   await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
   const currentTarget=anchor({pin:position});
   if(!currentTarget)throw new Error('The pinned element moved. Try again.');
   const viewport={width:innerWidth,height:innerHeight,scrollX,scrollY};
   const screenshotPin=viewportPin(pinBounds(currentTarget,position),position,viewport);
   if(screenshotPin.x<0||screenshotPin.x>1||screenshotPin.y<0||screenshotPin.y>1)throw new Error('Scroll the selected pin into view before capturing.');
   await send({...request,pin:position,screenshotPin,viewport});
  }finally{host.style.visibility='visible';}
 }
 type Draft={pin:typeof pin;title:string;description:string;project:string;name:string};
 // Drafts live only in this document and are discarded when the session ends.
 const drafts=new Map<string,Draft>();
 let readDraft:(()=>Draft)|undefined;
 function form(saved?:Draft){
  shadow.append(draftMarker,composer);positionDraft();updateToolbar();
  composer.append(el('h2','New feedback'),el('small','Screenshot captures the current viewport.'));
  const projectLabel=el('label','Project'),projectSelect=el('select');projectSelect.setAttribute('aria-label','Project');
  function projectOptions(selected:string){projectSelect.replaceChildren();for(const project of projects){const option=el('option',project.name);option.value=project._id;projectSelect.append(option);}if(canCreateProjects){const option=el('option','+ Create a new project');option.value='__new__';projectSelect.append(option);}projectSelect.value=selected;}
  projectOptions(projectId||'__new__');projectLabel.append(projectSelect);composer.append(projectLabel);const projectControl=searchSelect(projectSelect);selects.set(projectSelect,projectControl);
  const newProject=el('div');newProject.hidden=true;const nameLabel=el('label','New project name'),name=el('input');name.maxLength=100;name.value=new URL(pinPage).hostname;nameLabel.append(name);
  const createProject=button('Create project',()=>void(async()=>{if(!name.value.trim()){error('Enter a project name');return;}createProject.disabled=true;submit.disabled=true;try{const project=await send({type:'create-project',expectedPage:pinPage,name:name.value});projects=[...projects,project];projectOptions(project._id);projectControl.update();newProject.hidden=true;}catch(e){error((e as Error).message);}finally{createProject.disabled=false;submit.disabled=projectSelect.value==='__new__';}})());
  newProject.append(nameLabel,createProject);composer.append(newProject);
  projectSelect.onchange=()=>{newProject.hidden=projectSelect.value!=='__new__';submit.disabled=!newProject.hidden;if(!newProject.hidden)name.focus();};
  const title=el('input');title.placeholder='What needs attention?';title.maxLength=200;const description=el('textarea');description.placeholder='Describe what happened';description.maxLength=10000;const submit=button('Capture & submit',()=>void(async()=>{
  if(!title.value.trim()){error('A title is required');return;}
  submit.disabled=true;
  try{
   await capturePin(pin,{type:'create',projectId:projectSelect.value,expectedPage:pinPage,title:title.value,description:description.value});
   if(!visible){
    visible=true;
    void send({type:'visibility',visible:true}).catch(()=>{});
   }
   reset();
   try{await refresh();}
   catch{error('Feedback saved. Reload the page to refresh pins.');}
  }catch(e){error((e as Error).message);}finally{submit.disabled=false;}
 })());
  const titleLabel=el('label','Title'),detailsLabel=el('label','Details'),actions=el('div');
  titleLabel.append(title);detailsLabel.append(description);
  actions.className='form-actions';actions.append(submit,cancelButton(reset));
  composer.append(titleLabel,detailsLabel,actions);
  readDraft=()=>({pin,title:title.value,description:description.value,project:projectSelect.value,name:name.value});
  if(saved){
   title.value=saved.title;description.value=saved.description;name.value=saved.name;
   projectSelect.value=saved.project;
   projectControl.update();
   newProject.hidden=saved.project!=='__new__';
   submit.disabled=!newProject.hidden||!projectSelect.value;
   return;
  }
  if(!projectId&&canCreateProjects){newProject.hidden=false;submit.disabled=true;name.focus();}
  else title.focus();
 }

 let popover:HTMLElement|null=null,popoverId='',detailRequest=0;
 let picker:ReturnType<typeof mentionMenu>|undefined;
 function closePopover(returnFocus=false){picker?.destroy();picker=undefined;const id=popoverId;popover?.remove();popover=null;popoverId='';detailRequest++;pins.forEach(p=>p.classList.remove('selected'));if(id&&!showResolved&&reports.some(r=>r._id===id&&r.status==='resolved'))renderPins();if(returnFocus)pins.get(id)?.focus();}
 function positionPopover(){
  if(!popover||!popoverId)return;
  const report=reports.find(r=>r._id===popoverId),target=report&&anchor(report);
  if(!target){closePopover();return;}
  const rect=pinBounds(target,report.pin),x=rect.left+rect.width*report.pin.x,y=rect.top+rect.height*report.pin.y;
  if(rect.clipped||x<0||x>innerWidth||y<0||y>innerHeight){popover.style.visibility='hidden';picker?.place();return;}
  // Inherit the host's hidden state during a screenshot.
  popover.style.visibility='';const box=popover.getBoundingClientRect();
  const position=pinPopoverPosition(x,y,box.width,box.height,innerWidth,innerHeight);
  popover.style.left=position.left+'px';popover.style.top=position.top+'px';
  picker?.place();
 }
 async function detail(id:string,nearPin=false){
  closePopover();const request=++detailRequest;let destination:HTMLElement;
  if(nearPin){
   stopPicking();popover=el('section');popover.className='dashboard popover';popover.setAttribute('role','dialog');popover.setAttribute('aria-label','Pinned feedback');popover.tabIndex=-1;popoverId=id;
   destination=el('div');destination.className='popover-content';
   const close=button('',()=>closePopover(true));close.innerHTML='<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>';close.className='popover-close';close.setAttribute('aria-label','Close feedback');close.title='Close feedback';
   destination.append(el('p','Loading feedback…'));popover.append(close,destination);shadow.append(popover);renderPins();popover.focus({preventScroll:true});
  }else{
   popover=el('section');popover.className='dashboard popover composer';
   popover.setAttribute('role','dialog');popover.setAttribute('aria-label','Feedback');
   destination=el('div');popover.append(button('Close',()=>closePopover()),destination);shadow.append(popover);
  }
  const currentRequest=request;
  const current=()=>currentRequest===detailRequest&&destination.isConnected;
  try{
   const data=await send({type:'detail',id});if(!current())return;
   const heading=el('h2',data.report.title);
   if(data.report.description){
    const description=el('div');
    description.className='description comment-markdown';
    description.innerHTML=renderComment(data.report.description,[],'report-'+data.report._id,data.profileBase,Boolean(data.report.apiSubmitted||data.report.visitorSubmitted));
    destination.replaceChildren(heading,description);
   }else{
    destination.replaceChildren(heading);
   }
   if(!nearPin&&!anchor(data.report))destination.append(el('small',data.report.pin?'The pinned element could not be found on this page.':'This feedback has no pin on the page.'));
   const status=el('select');status.setAttribute('aria-label','Feedback status');
   let resolvedOption:HTMLOptionElement|undefined;
   const syncResolveOption=()=>{
    if(!resolvedOption)return;
    const reason=resolveBlockReason(pendingApproverIds(data.report).length);
    const blocked=data.report.status!=='resolved'&&Boolean(reason);
    resolvedOption.disabled=blocked;
    resolvedOption.textContent=blocked?statusLabels.resolved+' ('+reason+')':statusLabels.resolved;
   };
   for(const [value,label] of Object.entries(statusLabels)){const option=el('option',label);option.value=value;if(value==='resolved')resolvedOption=option;status.append(option);}
   syncResolveOption();status.value=data.report.status;
   status.onchange=async()=>{
    if(status.disabled)return;
    const next=status.value;
    status.disabled=true;
    try{
     const updated=await send({type:'status',id,status:next});
     Object.assign(data.report,updated&&typeof updated==='object'?updated:{status:next});
     const report=reports.find(r=>r._id===id);
     if(report)Object.assign(report,updated&&typeof updated==='object'?updated:{status:next});
     syncResolveOption();
     if(!nearPin)renderPins();
    }catch(e){
     status.value=data.report.status;
     if(current())error((e as Error).message,destination);
    }finally{status.disabled=false;selects.get(status)?.update();}
   };
   destination.append(status);selects.set(status,searchSelect(status));
   if(nearPin&&data.report.pin&&!data.guest){
    const note=el('small','Captures the visible area of this tab. Earlier screenshots stay in the inbox.');
    note.setAttribute('role','status');
    const update=button(data.report.hasScreenshot?'Update screenshot':'Add screenshot',async()=>{
     update.disabled=true;
     try{
      await capturePin(data.report.pin,{type:'update-screenshot',id});
      update.textContent='Update screenshot';
      note.className='notice';
      note.textContent='Screenshot saved. View its history in the inbox.';
     }catch(cause){
      note.className='error';
      note.textContent=(cause as Error).message;
     }finally{
      update.disabled=false;
      if(current()){positionPopover();update.focus({preventScroll:true});}
     }
    });
    update.className='secondary';
    const action=el('div');
    action.className='screenshot-action';
    action.append(update,note);
    destination.append(action);
   }
   destination.append(el('h3','Comments'));
   const currentUserId=typeof data.currentUserId==='string'?data.currentUserId:'';
   const thumbsSvg=(active:boolean)=>active
    ?'<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="2" y="10" width="4" height="12" rx="1.5"/><path d="M8 10.2c0-.4.16-.78.44-1.06l3.35-5.86A2.2 2.2 0 0 1 15.6 5.2L14.5 9.5h5.2a2.3 2.3 0 0 1 2.22 2.9l-2.1 7.6A2.5 2.5 0 0 1 17.4 22H9.5A1.5 1.5 0 0 1 8 20.5V10.2Z"/></svg>'
    :'<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>';
   for(const comment of data.comments){
    const item=el('div');
    item.className='comment-item';
    const block=el('div');
    block.className='comment-markdown';
    block.innerHTML=renderComment(comment.body,comment.mentions,comment._id,data.profileBase,!!comment.apiSubmitted);
    item.append(block);
    if(currentUserId){
     const bar=el('div');
     bar.className='comment-reactions';
     bar.setAttribute('role','group');
     bar.setAttribute('aria-label','Comment reactions');
     let state:CommentReactions=comment.reactions||{};
     let busy=false;
     const buttons=COMMENT_REACTIONS.map(meta=>{
      const btn=document.createElement('button');
      btn.type='button';
      btn.setAttribute('aria-label',meta.label);
      btn.title=meta.label;
      btn.onclick=async()=>{
       if(busy)return;
       busy=true;
       const previous=state;
       const active=!reactionUserIds(state,meta.key).includes(currentUserId);
       state=toggleReactionLocally(state,meta.key,currentUserId,active);
       renderBar();
       try{
        const res=await send({type:'react',id,commentId:comment._id,reaction:meta.key,active});
        if(!current())return;
        state=res.reactions||{};
        destination.querySelector(':scope > .error')?.remove();
       }catch(cause){
        if(!current())return;
        state=previous;
        error((cause as Error).message,destination);
       }finally{
        busy=false;
        if(current()){
         renderBar();
         if(nearPin)positionPopover();
        }
       }
      };
      bar.append(btn);
      return {btn,meta};
     });
     function renderBar(){
      for(const {btn,meta} of buttons){
       const users=reactionUserIds(state,meta.key);
       const count=users.length;
       const active=users.includes(currentUserId);
       btn.className='reaction-btn'+(active?' active':'')+(count>0?' has-count':'');
       btn.setAttribute('aria-pressed',String(active));
       btn.setAttribute('aria-disabled',String(busy));
       btn.setAttribute('aria-description',String(count));
       btn.innerHTML=thumbsSvg(active);
       if(count>0){const num=el('span',String(count));num.className='reaction-count';btn.append(num);}
      }
     }
     renderBar();
     item.append(bar);
    }
    destination.append(item);
   }
   if(!data.comments.length)destination.append(el('p','No comments yet.'));
   const input=el('textarea');input.className='comment-input';input.placeholder='Add a comment';input.setAttribute('aria-label','Add a comment');input.maxLength=5000;
   const suggestions=el('div');suggestions.className='mention-menu';suggestions.setAttribute('aria-label','Mention suggestions');
   const post=button('Comment',()=>{if(!input.value.trim())return;post.disabled=true;void send({type:'comment',id,body:input.value}).then(()=>{if(current())return detail(id,nearPin);}).catch(e=>{if(current()){error(e.message,destination);post.disabled=false;}});});destination.append(input,suggestions,el('small','Type @ to tag a project participant.'),post);
   picker=mentionMenu(suggestions,{input,people:data.mentionable||[],search:(query,after)=>send({type:'mentions',id,query,after})});
   if(nearPin)positionPopover();
  }catch(e){if(current()){error((e as Error).message,destination);if(nearPin)positionPopover();}}
 }
 document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||shadow.querySelector('.fn-select-menu:not([hidden])'))return;
  if(picker?.dismiss()){event.preventDefault();event.stopPropagation();return;}
  if(popover){event.preventDefault();closePopover(true);}
  else if(picking||composer.isConnected){event.preventDefault();reset();}
  else if(toolbar.isConnected){event.preventDefault();closeToolbar();}
 },true);
 document.addEventListener('click',event=>{if(popover&&!event.composedPath().includes(host))closePopover();},true);
 function place(target:Element,input:PinPosition|MouseEvent){
  const rect=target.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0)return;
  const selector=selectorForPin(target);
  if(selector.length>1000||document.querySelectorAll(selector).length!==1){stopPicking();error('Cannot anchor uniquely. Choose another element.');updateToolbar();return;}
  pinPage=location.href;
  pin=pinForPosition(target,selector,rect,input);
  stopPicking();form();
 }
 document.addEventListener('click',event=>{
  if(!picking||event.composedPath().includes(host))return;
  event.preventDefault();event.stopImmediatePropagation();
  if(event.target instanceof Element)place(event.target,event);
 },true);
 let linkedHash='',requestedHash='';
 function locateLinkedPin(){
  if(!activatedPage||currentPage()!==activatedPage||linkedHash===location.hash)return;
  const link=readIssueLocation(location.hash);
  if(!link){linkedHash='';return;}
  const target=findPinAnchor(document,link,host);
  if(!target)return; // Retry when the site's content loads.
  const hash=location.hash;
  // Old links identify a position only. Never open an editable thread by coordinates.
  if(!link.reportId){linkedHash=hash;scrollToPin(target,link);return;}
  if(composer.isConnected||picking)return;
  if(projectId!==link.projectId){
   if(requestedHash===hash||!projects.some(p=>p._id===link.projectId))return;
   requestedHash=hash;
   void send({type:'view-project',projectId:link.projectId,reportId:link.reportId}).then(data=>{
    if(location.hash!==hash||currentPage()!==activatedPage||composer.isConnected||picking)return;
    applyPage(data);visible=true;reset();locateLinkedPin();
   }).catch(()=>{hint.textContent='Could not open the linked feedback.';});
   return;
  }
  const match=reports.find(r=>r._id===link.reportId&&r.projectId===projectId&&anchor(r)===target);
  if(match){
   linkedHash=hash;
   scrollToPin(target,match.pin);
   if(match.status==='resolved')showResolved=true;
   if(!visible){
    visible=true;
    void send({type:'visibility',visible:true}).catch(()=>{hint.textContent='Could not save pin visibility.';});
   }
   updateToolbar();renderPins();
   void detail(match._id,true);
  }
 }
 window.addEventListener('hashchange',()=>{linkedHash=requestedHash='';locateLinkedPin();});
 let scheduled=false;const reposition=()=>{if(scheduled)return;scheduled=true;requestAnimationFrame(()=>{scheduled=false;locateLinkedPin();renderPins();});};
 const pageObserver=new MutationObserver(reposition);
 const layoutObserver=new ResizeObserver(reposition);
 function watchPins(){
  if(host.hasAttribute('data-pins-active'))return;
  host.setAttribute('data-pins-active','');
  document.dispatchEvent(new Event('fieldnotes-extension-ready'));
  window.addEventListener('scroll',reposition,true);window.addEventListener('resize',reposition);
  document.addEventListener('load',reposition,true);
  document.addEventListener('transitionend',reposition,true);
  const root=document.body||document.documentElement;
  pageObserver.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['class','style','hidden','open','id']});
  layoutObserver.observe(root);
 }
 function stopWatchingPins(){
  drafts.clear();
  pageObserver.disconnect();layoutObserver.disconnect();
  host.removeAttribute('data-pins-active');
  document.dispatchEvent(new Event('fieldnotes-extension-dismissed'));
  window.removeEventListener('scroll',reposition,true);window.removeEventListener('resize',reposition);
  document.removeEventListener('load',reposition,true);
  document.removeEventListener('transitionend',reposition,true);
  activatedPage='';reports=[];visible=false;reset();
  if(!toolbar.isConnected)closeToolbar();
 }
 function applyPage(data:any){
  activatedPage=new URL(data.page).href.split('#')[0];reports=data.reports;
  projectId=data.projectId;projects=data.projects||[];canCreateProjects=data.canCreateProjects===true;
  viewProject.replaceChildren(...projects.map(project=>new Option(project.name,project._id)));
  viewProject.value=projectId;
 }
 chrome.runtime.onMessage.addListener((message,_sender,respond)=>{
  if(message.type==='resume-draft'){
   const active=pinPage===location.href&&composer.isConnected&&!!composer.querySelector('input');
   if(active){
    composer.querySelectorAll('.error').forEach(node=>node.remove());
    composer.querySelector('input')?.focus();
   }
   respond(active);return;
  }
  if(message.type==='check-capture'){
   const target=anchor({pin:message.pin});
   const viewport={width:innerWidth,height:innerHeight,scrollX,scrollY};
   let valid=false;
   try{
    valid=!!target&&(!message.id||message.id===popoverId)&&host.style.visibility==='hidden'&&message.viewport.width===innerWidth&&message.viewport.height===innerHeight&&message.viewport.scrollX===scrollX&&message.viewport.scrollY===scrollY&&
     JSON.stringify(viewportPin(pinBounds(target,message.pin),message.pin,viewport))===JSON.stringify(message.screenshotPin);
   }catch{/* An area moved beyond the viewport. */}
   respond(valid);return;
  }
  if(message.type==='toggle-toolbar'){toggleToolbar();return;}
  if(message.type==='theme'||message.type==='show')host.dataset.theme=message.theme==='light'||message.theme==='dark'?message.theme:'system';
  if(message.type==='dismiss'||message.type==='hide'){stopWatchingPins();return;}
  if(message.type==='begin-pin'){startPicking();return;}
  if(message.type!=='show')return;
  if(readDraft)drafts.set(pinPage.split('#')[0],readDraft());
  mountHost();watchPins();applyPage(message);visible=message.pinsVisible!==false;
  const report=message.focusReport&&reports.find(r=>r._id===message.focusReport);
  showResolved=report?.status==='resolved';reset();
  const saved=drafts.get(activatedPage);
  if(saved){
   drafts.delete(activatedPage);
   pin=saved.pin;pinPage=location.href;
   form(saved);return;
  }
  if(report)void goToPin(report).catch(e=>error(e.message));
  else locateLinkedPin();
 });
})();
