// Modal dialogs make outside elements inert or trap their focus. Keep the
// extension inside the active dialog, using the top layer for viewport layout.
export function mountModalAwareHost(host:HTMLElement,shadow:ShadowRoot) {
 host.setAttribute('popover','manual');
 let queued=false,disposed=false;
 const sync=()=>{
  if(disposed)return;
  queued=false;
  const dialogs=Array.from(document.querySelectorAll<HTMLElement>(':modal,[role="dialog"][aria-modal="true"],[role="alertdialog"][aria-modal="true"]'))
   .filter(element=>!element.closest('[inert]')&&element.getAttribute('aria-hidden')!=='true'&&element.getClientRects().length>0&&getComputedStyle(element).visibility!=='hidden');
  const native=dialogs.filter(element=>element.matches(':modal'));
  const candidates=native.length?native:dialogs;
  const focused=document.activeElement;
  // A nested dialog takes priority over its parent. Otherwise use focus, then
  // the last visible dialog (the usual stacking order for modal portals).
  const leaves=candidates.filter(element=>!candidates.some(other=>other!==element&&element.contains(other)));
  const modal=leaves.find(element=>focused&&element.contains(focused))||leaves.at(-1);
  const parent=modal||document.documentElement;
  const active=shadow.activeElement as HTMLElement|null;
  const moved=host.parentElement!==parent;
  if(moved)parent.append(host);
  if(!host.matches(':popover-open'))host.showPopover();
  if(moved&&active?.isConnected)active.focus({preventScroll:true});
 };
 const schedule=()=>{if(!queued){queued=true;queueMicrotask(sync);}};
 const observer=new MutationObserver(schedule);
 observer.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:['open','aria-modal','aria-hidden','inert','class','style','hidden']});
 document.addEventListener('toggle',schedule,true);
 document.addEventListener('close',schedule,true);
 // Keep typing and clicks in extension controls out of page-level modal and
 // shortcut handlers. Native input editing and extension handlers still run.
 const events=['focusin','focusout','keydown','keyup','keypress','beforeinput','input','paste','pointerdown','mousedown','click'];
 const stop=(event:Event)=>event.stopPropagation();
 for(const event of events)shadow.addEventListener(event,stop);
 sync();
 return ()=>{disposed=true;for(const event of events)shadow.removeEventListener(event,stop);observer.disconnect();document.removeEventListener('toggle',schedule,true);document.removeEventListener('close',schedule,true);};
}
