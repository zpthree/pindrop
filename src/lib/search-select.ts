import css from './search-select.css?raw';

let nextId=0;
/** Enhance a native select while preserving its form value, binding and validation. */
export function searchSelect(select:HTMLSelectElement,_value?:unknown){
 const root=select.getRootNode() as Document|ShadowRoot;
 if(!root.querySelector('[data-fieldnotes-select-style]')){
  const style=document.createElement('style');style.dataset.fieldnotesSelectStyle='';style.textContent=css;
  (root instanceof Document?root.head:root).append(style);
 }
 const id='fn-options-'+(++nextId);
 const button=document.createElement('button');button.type='button';button.className='fn-select';button.setAttribute('role','combobox');
 button.setAttribute('aria-haspopup','listbox');button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls',id);
 const label=document.createElement('span');label.className='fn-select-label';
 button.append(label);button.insertAdjacentHTML('beforeend','<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m6 9 6 6 6-6"/></svg>');
 const originalTab=select.getAttribute('tabindex'),originalAria=select.getAttribute('aria-hidden');
 select.classList.add('fn-select-native');select.tabIndex=-1;select.setAttribute('aria-hidden','true');select.after(button);
 const menu=document.createElement('div');menu.className='fn-select-menu';menu.hidden=true;menu.setAttribute('popover','manual');
 const search=document.createElement('input');search.type='search';search.autocomplete='off';search.placeholder='Search options…';search.setAttribute('role','combobox');search.setAttribute('aria-autocomplete','list');search.setAttribute('aria-expanded','true');search.setAttribute('aria-controls',id);
 const list=document.createElement('div');list.id=id;list.className='fn-select-options';list.setAttribute('role','listbox');
 const error=document.createElement('p');error.className='fn-select-error';error.hidden=true;error.setAttribute('role','alert');
 const dialog=select.closest('dialog');
 menu.append(search,list,error);(dialog||(root instanceof Document?root.body:root)).append(menu);
 let open=false,active=-1,items:HTMLOptionElement[]=[],destroyed=false;
 function name(){
  const explicit=select.getAttribute('aria-label');if(explicit)return explicit;
  return Array.from(select.labels||[]).map(node=>{const copy=node.cloneNode(true) as HTMLElement;copy.querySelectorAll('select,button,input,textarea').forEach(el=>el.remove());return copy.textContent?.trim();}).filter(Boolean).join(' ')||'Choose an option';
 }
 function place(){
  if(!open)return;
  const rect=button.getBoundingClientRect(),viewport=window.visualViewport;
  const left=viewport?.offsetLeft||0,top=viewport?.offsetTop||0,width=viewport?.width||innerWidth,height=viewport?.height||innerHeight;
  const below=top+height-rect.bottom-8,above=rect.top-top-8,up=below<220&&above>below;
  const available=Math.max(100,Math.min(320,(up?above:below)-8)),menuWidth=Math.min(Math.max(rect.width,220),width-16);
  menu.style.width=menuWidth+'px';list.style.maxHeight=Math.max(48,available-64)+'px';
  menu.style.left=Math.max(left+8,Math.min(rect.left,left+width-menuWidth-8))+'px';
  menu.style.top=(up?Math.max(top+8,rect.top-menu.getBoundingClientRect().height-6):rect.bottom+6)+'px';
 }
 function highlight(scroll=false){
  Array.from(list.children).forEach((el,index)=>(el as HTMLElement).dataset.active=String(index===active));
  const item=items[active];search.setAttribute('aria-activedescendant',item?id+'-'+active:'');
  if(scroll&&item)list.children[active]?.scrollIntoView({block:'nearest'});
 }
 function choose(option:HTMLOptionElement){
  if(option.disabled||option.parentElement instanceof HTMLOptGroupElement&&option.parentElement.disabled)return;
  option.selected=true;
  select.dispatchEvent(new Event('input',{bubbles:true}));select.dispatchEvent(new Event('change',{bubbles:true}));
  close(true);sync();
 }
 function render(){
  const query=search.value.toLocaleLowerCase().trim();
  items=Array.from(select.options).filter(option=>!option.hidden&&option.text.toLocaleLowerCase().includes(query));
  list.replaceChildren();
  for(const [index,option] of items.entries()){
   const row=document.createElement('div');row.id=id+'-'+index;row.className='fn-select-option';row.setAttribute('role','option');
   row.setAttribute('aria-selected',String(option.selected));row.setAttribute('aria-disabled',String(option.disabled||option.parentElement instanceof HTMLOptGroupElement&&option.parentElement.disabled));
   const text=document.createElement('span');text.textContent=option.text;row.append(text);
   if(option.selected){row.insertAdjacentHTML('beforeend','<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>');}
   row.onpointerdown=e=>e.preventDefault();row.onclick=()=>choose(option);row.onpointermove=()=>{active=index;highlight();};list.append(row);
  }
  if(!items.length){const empty=document.createElement('p');empty.className='fn-select-empty';empty.textContent='No matching options';list.append(empty);}
  active=items.findIndex(option=>option.selected);if(active<0)active=items.findIndex(option=>!option.disabled);
  highlight();place();
 }
 function close(focus=false){
  if(!open)return;open=false;button.setAttribute('aria-expanded','false');
  if(typeof menu.hidePopover==='function'&&menu.matches(':popover-open'))menu.hidePopover();menu.hidden=true;error.hidden=true;
  if(focus&&button.isConnected)button.focus({preventScroll:true});
 }
 function show(){
  if(button.disabled||button.hidden||open)return;
  open=true;menu.hidden=false;button.setAttribute('aria-expanded','true');search.value='';render();
  if(typeof menu.showPopover==='function')menu.showPopover();place();search.focus({preventScroll:true});
 }
 function sync(){
  if(destroyed)return;
  button.hidden=select.hidden;
  const description=select.getAttribute('aria-describedby');
  if(description)button.setAttribute('aria-describedby',description);else button.removeAttribute('aria-describedby');
  button.disabled=select.disabled;button.setAttribute('aria-label',name());search.setAttribute('aria-label','Search '+name());
  list.setAttribute('aria-label',name());button.setAttribute('aria-required',String(select.required));
  label.textContent=select.selectedOptions[0]?.text||'Choose an option';
  if(select.disabled||select.hidden)close();else if(open)render();
 }
 function key(event:KeyboardEvent){
  if(event.key==='Escape'&&open){event.preventDefault();event.stopPropagation();close(true);return;}
  if(event.key==='Tab'&&open){close(true);return;}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'||event.key==='Home'||event.key==='End'){
   event.preventDefault();if(!open){show();return;}
   const enabled=items.map((_,i)=>i).filter(i=>list.children[i]?.getAttribute('aria-disabled')!=='true');
   if(!enabled.length){active=-1;highlight();return;}
   const pos=enabled.indexOf(active);
   active=event.key==='Home'?enabled[0]:event.key==='End'?enabled.at(-1)!:enabled[(pos+(event.key==='ArrowDown'?1:-1)+enabled.length)%enabled.length];
   highlight(true);
  }else if(event.key==='Enter'&&open){event.preventDefault();if(items[active])choose(items[active]);}
  else if(event.currentTarget===button&&event.key.length===1&&event.key!==' '&&!event.metaKey&&!event.ctrlKey&&!event.altKey){event.preventDefault();show();search.value=event.key;render();}
 }
 function outside(event:Event){if(root instanceof ShadowRoot&&event.target===root.host)return;if(open&&!event.composedPath().includes(menu)&&!event.composedPath().includes(button)){
  if(event.type==='pointerdown'&&event.target===dialog)event.preventDefault();
  close();
 }}
 function invalid(event:Event){
  event.preventDefault();
  if(select.form&&select.form.querySelector('input:invalid,select:invalid,textarea:invalid')!==select)return;
  show();error.textContent=select.validationMessage;error.hidden=false;place();}
 function focus(){button.focus();}
 button.onclick=()=>open?close(true):show();button.onkeydown=key;search.onkeydown=key;search.oninput=render;
 select.addEventListener('change',sync);select.addEventListener('invalid',invalid);select.addEventListener('focus',focus);
 document.addEventListener('pointerdown',outside,true);document.addEventListener('focusin',outside,true);
 if(root instanceof ShadowRoot){root.addEventListener('pointerdown',outside,true);root.addEventListener('focusin',outside,true);}
 window.addEventListener('resize',place);document.addEventListener('scroll',place,true);
 window.visualViewport?.addEventListener('resize',place);window.visualViewport?.addEventListener('scroll',place);
 const observer=new MutationObserver(sync);observer.observe(select,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden','aria-describedby','aria-label','disabled','label','selected','required']});
 function reset(){queueMicrotask(sync);}select.form?.addEventListener('reset',reset);
 function dialogClosed(){close();}dialog?.addEventListener('close',dialogClosed);
 sync();
 return {update(){queueMicrotask(sync);},destroy(){
  destroyed=true;close();dialog?.removeEventListener('close',dialogClosed);observer.disconnect();select.form?.removeEventListener('reset',reset);
  select.removeEventListener('change',sync);select.removeEventListener('invalid',invalid);select.removeEventListener('focus',focus);
  document.removeEventListener('pointerdown',outside,true);document.removeEventListener('focusin',outside,true);
  if(root instanceof ShadowRoot){root.removeEventListener('pointerdown',outside,true);root.removeEventListener('focusin',outside,true);}
  window.removeEventListener('resize',place);document.removeEventListener('scroll',place,true);
  window.visualViewport?.removeEventListener('resize',place);window.visualViewport?.removeEventListener('scroll',place);
  button.remove();menu.remove();select.classList.remove('fn-select-native');
  if(originalTab===null)select.removeAttribute('tabindex');else select.setAttribute('tabindex',originalTab);
  if(originalAria===null)select.removeAttribute('aria-hidden');else select.setAttribute('aria-hidden',originalAria);
 }};
}
