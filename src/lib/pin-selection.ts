export type PinPosition={x:number;y:number;width?:number;height?:number;scrollContent?:true};

// These helpers also run in the standalone visitor widget via Function.toString().
export function selectArea(root:Document|HTMLElement,layer:ShadowRoot|HTMLElement,enabled:()=>boolean,
 complete:(target:Element,position:PinPosition)=>void,color:string){
 const preview=document.createElement('div');
 preview.className='pin-selection';
 preview.style.cssText='position:fixed;pointer-events:none;box-sizing:border-box;z-index:2147483647;border:2px solid '+color+';background:color-mix(in srgb,'+color+' 10%,transparent)';
 let start:{id:number;x:number;y:number;target:Element}|undefined;
 let suppressClick=false;
 function cancel(){
  preview.remove();
  if(start)suppressClick=true;
  if(start?.target.hasPointerCapture(start.id))start.target.releasePointerCapture(start.id);
  start=undefined;
 }
 const listeners=new AbortController();
 const options={capture:true,signal:listeners.signal};
 const surface:EventTarget=root;
 surface.addEventListener('pointerdown',raw=>{
  const event=raw as PointerEvent;
  if(!event.isPrimary||event.button!==0)return;
  suppressClick=false;
  if(!enabled()||!(event.target instanceof Element)||('host' in layer&&event.composedPath().includes(layer.host)))return;
  event.preventDefault();event.stopImmediatePropagation();
  start={id:event.pointerId,x:event.clientX,y:event.clientY,target:event.target};
  if(event.isTrusted)event.target.setPointerCapture(event.pointerId);
 },options);
 function update(raw:Event){
  const event=raw as PointerEvent;
  if(!start||event.pointerId!==start.id)return;
  event.preventDefault();event.stopImmediatePropagation();
  const bounds=root instanceof HTMLElement?root.getBoundingClientRect():new DOMRect(0,0,innerWidth,innerHeight);
  const x=Math.max(bounds.left,Math.min(bounds.right,event.clientX));
  const y=Math.max(bounds.top,Math.min(bounds.bottom,event.clientY));
  const left=Math.min(start.x,x),top=Math.min(start.y,y);
  const width=Math.abs(start.x-x),height=Math.abs(start.y-y);
  // Allow for slight movement during a click.
  if(width<4||height<4){
   preview.remove();
   if(event.type==='pointerup'){
    cancel();
    suppressClick=false; // Let the normal point picker handle this click.
   }
   return;
  }
  if(event.type==='pointermove'){
   Object.assign(preview.style,{left:left+'px',top:top+'px',width:width+'px',height:height+'px'});
   if(!preview.isConnected)layer.append(preview);
   return;
  }
  let target:Element=root instanceof HTMLElement?root:start.target;
  cancel();
  // A drag can span several siblings. Anchor it to a containing element.
  while(!(root instanceof HTMLElement)&&target.parentElement){
   const r=target.getBoundingClientRect();
   if(r.left-.5<=left&&r.top-.5<=top&&r.right+.5>=left+width&&r.bottom+.5>=top+height)break;
   target=target.parentElement;
  }
  const style=getComputedStyle(target);
  const scrollContent=root instanceof Document&&target!==document.scrollingElement&&(
   (target.scrollHeight>target.clientHeight&&/auto|scroll|hidden/.test(style.overflowY))||
   (target.scrollWidth>target.clientWidth&&/auto|scroll|hidden/.test(style.overflowX)));
  const box=target.getBoundingClientRect();
  const rect=scrollContent?new DOMRect(box.left+target.clientLeft-target.scrollLeft,
   box.top+target.clientTop-target.scrollTop,target.scrollWidth,target.scrollHeight):box;
  if(!rect.width||!rect.height)return;
  const x1=Math.max(0,(left-rect.left)/rect.width),y1=Math.max(0,(top-rect.top)/rect.height);
  const w=Math.min(1-x1,width/rect.width),h=Math.min(1-y1,height/rect.height);
  if(w>0&&h>0)complete(target,{x:x1,y:y1,width:w,height:h,...(scrollContent?{scrollContent:true}:{})});
 }
 surface.addEventListener('pointermove',update,options);
 surface.addEventListener('pointerup',update,options);
 surface.addEventListener('pointercancel',cancel,options);
 window.addEventListener('blur',cancel,options);
 surface.addEventListener('click',event=>{
  if(!suppressClick||!(event as MouseEvent).detail)return;
  suppressClick=false;event.preventDefault();event.stopImmediatePropagation();
 },options);
 return {cancel,destroy(){cancel();listeners.abort();}};
}

// Legacy pins use the element border box. New selections spanning scrollable
// siblings are normalized against the scrollable content, including its offset.
type Bounds=DOMRect & {clipped?:boolean};
export function pinBounds(target:Element,pin:PinPosition):Bounds {
 const rect=target.getBoundingClientRect();
 const bounds:Bounds=pin.scrollContent
  ?new DOMRect(rect.left+target.clientLeft-target.scrollLeft,rect.top+target.clientTop-target.scrollTop,target.scrollWidth,target.scrollHeight)
  :rect;
 const x=bounds.left+bounds.width*pin.x,y=bounds.top+bounds.height*pin.y;
 const right=x+(pin.width??0)*bounds.width,bottom=y+(pin.height??0)*bounds.height;
 for(let parent=pin.scrollContent?target:target.parentElement;parent&&parent!==document.scrollingElement;parent=parent.parentElement){
  const style=getComputedStyle(parent);
  if(style.overflowX==='visible'&&style.overflowY==='visible')continue;
  const box=parent.getBoundingClientRect(),left=box.left+parent.clientLeft,top=box.top+parent.clientTop;
  if((style.overflowX!=='visible'&&(x<left-.01||right>left+parent.clientWidth+.01))||
     (style.overflowY!=='visible'&&(y<top-.01||bottom>top+parent.clientHeight+.01))){
   bounds.clipped=true;
   break;
  }
 }
 return bounds;
}

export function positionMarker(marker:HTMLElement,rect:Bounds,pin:PinPosition,color:string){
 marker.style.visibility=rect.clipped?'hidden':'';
 marker.style.left=(rect.left+rect.width*pin.x)+'px';
 marker.style.top=(rect.top+rect.height*pin.y)+'px';
 const existing=marker.querySelector<HTMLElement>('.pin-selection');
 if(!pin.width||!pin.height){existing?.remove();return;}
 const box=existing||document.createElement('span');
 box.className='pin-selection';
 box.style.cssText='position:absolute;pointer-events:none;box-sizing:border-box;left:50%;top:50%;border:2px solid '+color;
 box.style.width=rect.width*pin.width+'px';
 box.style.height=rect.height*pin.height+'px';
 if(!existing)marker.append(box);
}

export function viewportPin(rect:Bounds,pin:PinPosition,viewport:{width:number;height:number}):PinPosition{
 const x=(rect.left+rect.width*pin.x)/viewport.width,y=(rect.top+rect.height*pin.y)/viewport.height;
 if(rect.clipped)throw new Error('Scroll the entire selection into view before capturing.');
 if(!pin.width||!pin.height)return {x,y};
 const width=rect.width*pin.width/viewport.width,height=rect.height*pin.height/viewport.height;
 if(x<0||y<0||x+width>1.000001||y+height>1.000001)throw new Error('Scroll the entire selection into view before capturing.');
 return {x,y,width:Math.min(width,1-x),height:Math.min(height,1-y)};
}

// A cross-element selection can be a tiny part of a very tall ancestor.
// Recompute its center after each inner scroll before positioning the next one.
export function scrollToPin(target:Element,pin:PinPosition){
 let x=pin.x+(pin.width??0)/2,y=pin.y+(pin.height??0)/2;
 if(pin.scrollContent){
  const cx=x*target.scrollWidth,cy=y*target.scrollHeight;
  target.scrollTo({left:cx-target.clientWidth/2,top:cy-target.clientHeight/2,behavior:'instant'});
  const bounds=target.getBoundingClientRect();
  x=(target.clientLeft+cx-target.scrollLeft)/bounds.width;
  y=(target.clientTop+cy-target.scrollTop)/bounds.height;
 }
 for(let parent=target.parentElement;parent&&parent!==document.scrollingElement;parent=parent.parentElement){
  const style=getComputedStyle(parent);
  const rect=target.getBoundingClientRect(),bounds=parent.getBoundingClientRect();
  const left=rect.left+x*rect.width-bounds.left-parent.clientLeft-parent.clientWidth/2;
  const top=rect.top+y*rect.height-bounds.top-parent.clientTop-parent.clientHeight/2;
  parent.scrollBy({left:/auto|scroll|hidden/.test(style.overflowX)?left:0,top:/auto|scroll|hidden/.test(style.overflowY)?top:0,behavior:'instant'});
 }
 const rect=target.getBoundingClientRect();
 window.scrollBy({left:rect.left+x*rect.width-innerWidth/2,top:rect.top+y*rect.height-innerHeight/2,behavior:'instant'});
}

export type CaptureViewport = {width:number;height:number;scrollX?:number;scrollY?:number};
