import {insertMention,matchingParticipants,mentionQuery,type GuestSearch,type Participant} from './mentions';

// Textareas don't expose glyph rectangles. Measure the same text at the same
// wrapping width, including the suffix that can push a whole word to a new line.
function triggerRect(input:HTMLTextAreaElement) {
 const match=/(?:^|\s)(@\S*)$/.exec(input.value.slice(0,input.selectionStart));
 if(!match)return;
 const index=input.selectionStart-match[1].length;
 const mirror=document.createElement('div');
 const style=getComputedStyle(input);
 mirror.style.cssText='all:initial;position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;box-sizing:border-box';
 for(const property of [
  'font-family','font-size','font-weight','font-style','font-stretch','font-variant','font-kerning',
  'font-feature-settings','font-variation-settings','font-optical-sizing','font-size-adjust',
  'padding-top','padding-right','padding-bottom','padding-left','line-height','letter-spacing','word-spacing','text-indent','text-transform','text-align','direction','tab-size','white-space','overflow-wrap','word-break']){
  mirror.style.setProperty(property,style.getPropertyValue(property));
 }
 mirror.style.width=input.clientWidth+'px';
 const text=document.createTextNode(input.value);
 mirror.append(text);
 input.after(mirror);
 const range=document.createRange();
 range.setStart(text,index);
 range.setEnd(text,index+1);
 const glyph=range.getBoundingClientRect(),origin=mirror.getBoundingClientRect();
 mirror.remove();
 const box=input.getBoundingClientRect();
 return new DOMRect(box.left+input.clientLeft+glyph.left-origin.left-input.scrollLeft,
  box.top+input.clientTop+glyph.top-origin.top-input.scrollTop,glyph.width,glyph.height);
}

function visible(input:HTMLTextAreaElement,anchor:DOMRect,left:number,top:number,right:number,bottom:number){
 // A top-layer popover escapes clipping, but its trigger must still be visible.
 let node:Element|null=input;
 while(node){
  const style=getComputedStyle(node);
  if(style.visibility!=='visible'||style.display==='none')return false;
  const clipX=node===input||style.overflowX!=='visible';
  const clipY=node===input||style.overflowY!=='visible';
  if(clipX||clipY){
   const box=node.getBoundingClientRect(),x=box.left+node.clientLeft,y=box.top+node.clientTop;
   if(clipX){left=Math.max(left,x);right=Math.min(right,x+node.clientWidth);}
   if(clipY){top=Math.max(top,y);bottom=Math.min(bottom,y+node.clientHeight);}
  }
  // Fixed extension hosts can be mounted in a site's dialog. Ancestors of
  // the fixed host need not contain or clip the host's viewport.
  if(style.position==='fixed')break;
  node=node.parentElement;
 }
 return Math.max(left,anchor.left)<Math.min(right,anchor.right)&&Math.max(top,anchor.top)<Math.min(bottom,anchor.bottom);
}

export type MenuChoice={label:string;person?:Participant;choose:()=>void};
type Options={input:HTMLTextAreaElement;people:Participant[];search:GuestSearch;render?:(choices:MenuChoice[])=>void};

export function mentionMenu(menu:HTMLElement,options:Options){
 const {input}=options;
 const root=input.getRootNode() as Document|ShadowRoot;
 const controller=new AbortController();
 const {signal}=controller;
 menu.popover='manual';
 let dismissed=false,value='',caret=-1;
 let request=0,timer:number|undefined,waiting=false;
 function hide(){
  if(menu.matches(':popover-open'))menu.hidePopover();
 }
 function place(){
  if(!menu.isConnected||!input.isConnected)return;
  if(dismissed||!menu.childElementCount||!document.hasFocus()||(root.activeElement!==input&&!menu.contains(root.activeElement)))return hide();
  const anchor=triggerRect(input),view=window.visualViewport;
  const left=view?.offsetLeft??0,top=view?.offsetTop??0;
  const width=view?.width??innerWidth,height=view?.height??innerHeight;
  if(!anchor||width<64||height<64||!visible(input,anchor,left,top,left+width,top+height))return hide();
  // Appending guests must not flip the list out from under a pressed
  // account. The browser owns :active, so a lost pointerup cannot block
  // rendering, blur or future searches.
  if(menu.matches(':popover-open')&&menu.querySelector('button:active'))return;
  if(!menu.matches(':popover-open'))menu.showPopover();
  menu.style.maxWidth=(width-16)+'px';
  const above=anchor.top-top-14,below=top+height-anchor.bottom-14;
  const up=below<Math.min(220,menu.scrollHeight+2)&&above>below;
  menu.style.maxHeight=Math.min(220,height-16,Math.max(52,up?above:below))+'px';
  const bounds=menu.getBoundingClientRect();
  const x=Math.max(left+8,Math.min(anchor.left,left+width-bounds.width-8));
  const y=Math.max(top+8,Math.min(up?anchor.top-6-bounds.height:anchor.bottom+6,top+height-bounds.height-8));
  menu.style.left=x+'px';
  menu.style.top=y+'px';
 }
 function cancelSearch(){
  request++;
  waiting=false;
  clearTimeout(timer);
 }
 function dismiss(){
  if(!menu.matches(':popover-open')&&!(waiting&&root.activeElement===input))return false;
  dismissed=true;
  cancelSearch();
  hide();
  input.focus({preventScroll:true});
  return true;
 }
 function tag(person:Participant){
  dismiss();
  insertMention(input,person.username||person.email);
  // The caret can still be directly after the handle when the suffix starts
  // with whitespace. Suppress this exact state through focus/keyup/resize.
  value=input.value;
  caret=input.selectionStart;
  dismissed=true;
  input.dispatchEvent(new Event('input',{bubbles:true}));
 }
 function render(rows:MenuChoice[],appendFrom=0){
  if(options.render)options.render(rows);
  else {
   if(!appendFrom)menu.replaceChildren();
   menu.append(...rows.slice(appendFrom).map(row=>{
    const button=document.createElement('button');
    button.type='button';
    button.textContent=row.label;
    button.onclick=row.choose;
    return button;
   }));
  }
  if(!rows.length)hide();
  else if(options.render)queueMicrotask(place);
  else place();
 }
 function choices(people:Participant[]):MenuChoice[]{
  return people.map(person=>({label:'@'+(person.username||person.email),person,choose:()=>tag(person)}));
 }
 function suggest(){
  cancelSearch();
  menu.scrollTop=0;
  const prefix=mentionQuery(value,caret);
  if(prefix===undefined||prefix.length>254)return render([]);
  const query=prefix;
  const matches=matchingParticipants(options.people,query);
  const size=40;
  // Keep only the current page in the DOM. Save cursors so Previous can
  // return to accounts without loading every guest into the browser.
  function page(offset:number,cursors:string[]){
   cancelSearch();
   const current=request;
   input.focus({preventScroll:true});
   menu.scrollTop=0;
   const rows:MenuChoice[]=[];
   if(cursors.length||offset)rows.push({label:'Previous',choose:()=>cursors.length?page(offset,cursors.slice(0,-1)):page(offset-size,[])});
   if(!cursors.length)rows.push(...choices(matches.slice(offset,offset+size)));
   if(offset+size<matches.length){
    rows.push({label:'More',choose:()=>page(offset+size,[])});
    return render(rows);
   }
   render(rows);
   waiting=true;
   const appendFrom=rows.length;
   timer=window.setTimeout(async()=>{
    try{
     const {guests,next}=await options.search(query,cursors.at(-1)||'');
     if(current!==request)return;
     rows.push(...choices(guests));
     if(next)rows.push({label:'More',choose:()=>page(offset,[...cursors,next])});
    }catch{
     if(current!==request)return;
     rows.push({label:'Retry guest search',choose:()=>page(offset,cursors)});
    }
    waiting=false;
    render(rows,appendFrom);
   },cursors.length?0:150);
  }
  page(0,[]);
 }
 function track(){
  if(root.activeElement!==input)return;
  if(value===input.value&&caret===input.selectionStart)return place();
  value=input.value;
  caret=input.selectionStart;
  dismissed=false;
  suggest();
 }
 function escape(event:KeyboardEvent){
  if(event.key==='Escape'&&dismiss()){event.preventDefault();event.stopPropagation();}
 }
 function scroll(event:Event){
  if(event.target!==menu)place();
 }
 function blur(event:FocusEvent){
  if(event.relatedTarget!==input&&!menu.contains(event.relatedTarget as Node|null))hide();
 }
 // A native scrollbar press can focus the nearest focusable ancestor
 // (e.g. the enclosing dialog). Keep that transfer inside the picker.
 menu.tabIndex=-1;
 menu.addEventListener('focus',event=>{
  if(event.relatedTarget===input)input.focus({preventScroll:true});
 },{signal});
 // Preserve the caret even where clicking a button doesn't focus it.
 // Leave native scrollbar gestures and touch scrolling alone.
 menu.addEventListener('mousedown',event=>{
  if(event.button!==0)return;
  const box=menu.getBoundingClientRect(),left=box.left+menu.clientLeft;
  if(event.clientX>=left&&event.clientX<left+menu.clientWidth)event.preventDefault();
 },{signal});
 function reposition(){requestAnimationFrame(()=>{if(!signal.aborted)place();});}
 for(const event of ['pointerup','pointercancel','contextmenu']){
  window.addEventListener(event,reposition,{capture:true,signal});
 }
 window.addEventListener('blur',hide,{signal});
 window.addEventListener('focus',place,{signal});
 const observer=new ResizeObserver(place);
 observer.observe(input);
 observer.observe(menu);
 window.addEventListener('scroll',scroll,{capture:true,signal});
 if(root instanceof ShadowRoot)root.addEventListener('scroll',scroll,{capture:true,signal});
 window.addEventListener('resize',place,{signal});
 window.visualViewport?.addEventListener('resize',place,{signal});
 window.visualViewport?.addEventListener('scroll',place,{signal});
 for(const node of [input,menu]){
  node.addEventListener('focusout',blur,{signal});
  node.addEventListener('keydown',escape,{signal});
 }
 for(const event of ['input','click','keyup','focus','selectionchange'])input.addEventListener(event,track,{signal});
 track();
 return {place,dismiss,update(next:Options){
  const changed=options.people!==next.people;
  options=next;
  if(changed&&!dismissed){cancelSearch();caret=-1;track();}
 },destroy(){
  cancelSearch();
  controller.abort();
  observer.disconnect();
  hide();
 }};
}
