/** Temporarily move a pin without changing its saved coordinates. */
export function peekPin(node:HTMLButtonElement){
 let pointer:number|null=null,startX=0,startY=0,moved=false,suppressClick=false,timer:ReturnType<typeof setTimeout>;
 const originalTouchAction=node.style.touchAction;
 node.style.touchAction='none';
 function down(event:PointerEvent){
  if(event.button!==0||pointer!==null)return;
  clearTimeout(timer);suppressClick=false;pointer=event.pointerId;startX=event.clientX;startY=event.clientY;moved=false;
  node.style.transition='none';node.setPointerCapture(pointer);
 }
 function move(event:PointerEvent){
  if(event.pointerId!==pointer)return;
  const x=event.clientX-startX,y=event.clientY-startY;
  if(!moved&&Math.hypot(x,y)<4)return;
  moved=true;event.preventDefault();node.style.translate=`${x}px ${y}px`;node.style.cursor='grabbing';
  node.dispatchEvent(new CustomEvent('pin-peek',{bubbles:true}));
 }
 function release(event:PointerEvent){
  if(event.pointerId!==pointer)return;
  const id=pointer;pointer=null;
  suppressClick=moved;
  node.style.transition=window.matchMedia('(prefers-reduced-motion: reduce)').matches?'none':'translate 240ms cubic-bezier(.2,.9,.3,1.25)';
  node.style.translate='0px 0px';node.style.cursor='';
  if(node.hasPointerCapture(id))node.releasePointerCapture(id);
  // A cancelled pointer has no click; do not suppress a later intentional click.
  timer=setTimeout(()=>{suppressClick=false;},0);
  node.dispatchEvent(new CustomEvent('pin-peek',{bubbles:true}));
 }
 function click(event:MouseEvent){if(suppressClick){event.preventDefault();event.stopImmediatePropagation();suppressClick=false;}}
 node.addEventListener('pointerdown',down);node.addEventListener('pointermove',move);
 node.addEventListener('pointerup',release);node.addEventListener('pointercancel',release);node.addEventListener('lostpointercapture',release);node.addEventListener('click',click,true);
 return {destroy(){clearTimeout(timer);node.removeEventListener('pointerdown',down);node.removeEventListener('pointermove',move);node.removeEventListener('pointerup',release);node.removeEventListener('pointercancel',release);node.removeEventListener('lostpointercapture',release);node.removeEventListener('click',click,true);node.style.touchAction=originalTouchAction;}};
}
