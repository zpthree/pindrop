import type {PinPosition,pinBounds,scrollToPin,viewportPin} from './pin-selection';
import type {feedbackPng} from './feedback-image';

type CaptureDevices=MediaDevices&{setCaptureHandleConfig(config:{handle?:string;permittedOrigins?:string[]}):void};
type CaptureTrack=MediaStreamTrack&{getCaptureHandle():{handle:string}|null};
export type CaptureMode='pin'|'visible'|'full';

export async function captureViewport(anchor:Element|null,pin:PinPosition|null,host:HTMLElement,isCurrentPage:()=>boolean,encode:typeof feedbackPng,project:typeof viewportPin,scroll:typeof scrollToPin,measure:typeof pinBounds,mode:CaptureMode='pin',signal?:AbortSignal){
 const devices=navigator.mediaDevices as CaptureDevices|undefined;
 if(window!==window.top||!devices?.getDisplayMedia||!devices.setCaptureHandleConfig)throw new Error('Tab capture is unavailable here. You can submit the issue without a screenshot.');
 const handle=crypto.randomUUID();
 const video=document.createElement('video');
 video.muted=true;video.playsInline=true;
 let stream:MediaStream|undefined,timer:number|undefined;
 const origScrollX=scrollX,origScrollY=scrollY;
 let scrolled=false;
 type StyleTarget=HTMLElement|SVGElement;
 type SavedStyle={el:StyleTarget;opacity:string;opacityPrio:string;visibility:string;visibilityPrio:string;transition:string;transitionPrio:string};
 const hiddenChrome:SavedStyle[]=[];
 const hiddenSet=new WeakSet<Element>();
 devices.setCaptureHandleConfig({handle,permittedOrigins:[location.origin]});
 try{
  if(signal?.aborted)throw new Error('Capture cancelled.');
  if(mode==='pin'){
   if(!isCurrentPage()||!anchor||!pin||!anchor.isConnected)throw new Error('The pinned page changed. Place the pin again.');
   if(!pin.width||pin.scrollContent||measure(anchor,pin).clipped)scroll(anchor,pin);
  }else if(!isCurrentPage()){
   throw new Error('The page changed. Try capturing again.');
  }
  host.style.visibility='hidden';
  const options={video:{displaySurface:'browser'},audio:false,preferCurrentTab:true,monitorTypeSurfaces:'exclude',surfaceSwitching:'exclude'};
  stream=await devices.getDisplayMedia(options);
  if(signal?.aborted)throw new Error('Capture cancelled.');
  const track=stream.getVideoTracks()[0] as CaptureTrack|undefined;
  if(track?.getCaptureHandle?.()?.handle!==handle)throw new Error('Choose this tab to capture the page.');
  if(!isCurrentPage()||(mode==='pin'&&(!anchor||!anchor.isConnected)))throw new Error(mode==='pin'?'The pinned page changed. Place the pin again.':'The page changed. Try capturing again.');
  video.srcObject=stream;
  try{
   await Promise.race([
    // Let the browser settle after showing the tab-sharing bar.
    video.play().then(async()=>{
     await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
    }),
    new Promise<never>((_,reject)=>{timer=window.setTimeout(()=>reject(new Error('Could not read the tab screenshot. Try again.')),5000);})
   ]);
  }finally{
   window.clearTimeout(timer);
   timer=undefined;
  }
  if(signal?.aborted)throw new Error('Capture cancelled.');
  if(!isCurrentPage()||track.getCaptureHandle()?.handle!==handle||(mode==='pin'&&(!anchor||!pin||!anchor.isConnected))){
   throw new Error(mode==='pin'?'The pinned page changed. Place the pin again.':'The page changed. Try capturing again.');
  }
  if(mode==='pin'&&anchor&&pin){
   const viewport={width:innerWidth,height:innerHeight,scrollX,scrollY};
   const screenshotPin=project(measure(anchor,pin),pin,viewport);
   if(screenshotPin.x<0||screenshotPin.x>1||screenshotPin.y<0||screenshotPin.y>1)throw new Error('Scroll the pin into view and try again.');
   const screenshot=encode(video,video.videoWidth,video.videoHeight);
   return {screenshot,screenshotPin,viewport};
  }
  if(mode==='visible'){
   const viewport={width:innerWidth,height:innerHeight,scrollX,scrollY};
   const screenshot=encode(video,video.videoWidth,video.videoHeight);
   return {screenshot,viewport};
  }
  const vw=Math.max(1,innerWidth),vh=Math.max(1,innerHeight);
  const rawClientH=document.compatMode==='BackCompat'?(document.body?.clientHeight||0):document.documentElement.clientHeight;
  const contentVh=rawClientH>0&&rawClientH<=vh?rawClientH:vh;
  const totalHeight=Math.min(Math.max(document.documentElement.scrollHeight,document.body?.scrollHeight||0,contentVh),16000);
  if(totalHeight<=contentVh+2||!video.videoWidth||!video.videoHeight){
   const viewport={width:Math.min(20000,Math.round(vw)),height:Math.min(20000,Math.round(vh)),scrollX:Math.max(0,Math.round(scrollX)),scrollY:Math.max(0,Math.round(scrollY))};
   const screenshot=encode(video,video.videoWidth,video.videoHeight);
   return {screenshot,viewport};
  }
  const startVideoW=video.videoWidth,startVideoH=video.videoHeight;
  const scaleY=startVideoH/vh;
  const fullPixelHeight=Math.max(1,Math.round(totalHeight*scaleY));
  const canvasScale=Math.min(1,2048/startVideoW,8192/fullPixelHeight);
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(startVideoW*canvasScale));
  canvas.height=Math.max(1,Math.round(fullPixelHeight*canvasScale));
  const ctx=canvas.getContext('2d');
  if(!ctx)throw new Error('Could not read the tab screenshot. Try again.');
  scrolled=true;
  type VideoWithRvfc=HTMLVideoElement&{requestVideoFrameCallback?:(cb:()=>void)=>number;cancelVideoFrameCallback?:(id:number)=>void};
  const rvfcVideo=video as VideoWithRvfc;
  const waitFrame=()=>new Promise<void>((resolve,reject)=>{
   if(signal?.aborted){reject(new Error('Capture cancelled.'));return;}
   if(track.readyState!=='live'){reject(new Error('Tab sharing ended before full-page capture finished. Try again.'));return;}
   let done=false,settleTimer=0,stepTimer=0,raf1=0,raf2=0,rvfcId=0;
   const cleanup=()=>{
    window.clearTimeout(settleTimer);
    window.clearTimeout(stepTimer);
    if(raf1)cancelAnimationFrame(raf1);
    if(raf2)cancelAnimationFrame(raf2);
    if(rvfcId&&typeof rvfcVideo.cancelVideoFrameCallback==='function')rvfcVideo.cancelVideoFrameCallback(rvfcId);
    track.removeEventListener('ended',onEnded);
    signal?.removeEventListener('abort',onAbort);
   };
   const finish=(error?:Error)=>{
    if(done)return;
    done=true;
    cleanup();
    if(error)reject(error);else resolve();
   };
   const onEnded=()=>finish(new Error('Tab sharing ended before full-page capture finished. Try again.'));
   const onAbort=()=>finish(new Error('Capture cancelled.'));
   track.addEventListener('ended',onEnded);
   signal?.addEventListener('abort',onAbort);
   stepTimer=window.setTimeout(()=>finish(new Error('Full-page capture timed out. Keep this tab active and try again.')),2000);
   settleTimer=window.setTimeout(()=>{
    if(done)return;
    if(typeof rvfcVideo.requestVideoFrameCallback==='function'){
     rvfcId=rvfcVideo.requestVideoFrameCallback(()=>finish());
    }else{
     raf1=requestAnimationFrame(()=>{
      if(done)return;
      raf2=requestAnimationFrame(()=>finish());
     });
    }
   },120);
  });
  const hideRepeatedChrome=()=>{
   const toHide:StyleTarget[]=[];
   for(const el of document.querySelectorAll('*')){
    if((!(el instanceof HTMLElement)&&!(el instanceof SVGElement))||el===host||host.contains(el)||hiddenSet.has(el))continue;
    const style=getComputedStyle(el);
    if(style.display==='none'||style.visibility==='hidden'||style.opacity==='0')continue;
    if(style.position!=='fixed'&&style.position!=='sticky')continue;
    const rect=el.getBoundingClientRect();
    if(rect.width<=0||rect.height<=0||rect.height>=contentVh*0.45)continue;
    if(style.position==='sticky'&&rect.top>4)continue;
    toHide.push(el);
   }
   for(const el of toHide){
    hiddenSet.add(el);
    hiddenChrome.push({
     el,
     opacity:el.style.getPropertyValue('opacity'),
     opacityPrio:el.style.getPropertyPriority('opacity'),
     visibility:el.style.getPropertyValue('visibility'),
     visibilityPrio:el.style.getPropertyPriority('visibility'),
     transition:el.style.getPropertyValue('transition'),
     transitionPrio:el.style.getPropertyPriority('transition')
    });
    el.style.setProperty('transition','none','important');
    el.style.setProperty('opacity','0','important');
    el.style.setProperty('visibility','hidden','important');
   }
  };
  let drawnCssY=0,prevActualY=-1,targetY=0;
  for(let step=0;step<24;step++){
   window.scrollTo({left:origScrollX,top:targetY,behavior:'instant'});
   await waitFrame();
   if(signal?.aborted)throw new Error('Capture cancelled.');
   if(!isCurrentPage())throw new Error('The page changed. Try capturing again.');
   if(track.readyState!=='live'||track.getCaptureHandle()?.handle!==handle){
    throw new Error('Tab sharing ended before full-page capture finished. Try again.');
   }
   if(Math.max(1,innerWidth)!==vw||Math.max(1,innerHeight)!==vh||video.videoWidth!==startVideoW||video.videoHeight!==startVideoH){
    throw new Error('The browser window resized during full-page capture. Try again.');
   }
   const actualY=Math.max(0,Math.round(scrollY));
   if(step===0&&actualY>2)throw new Error('Could not scroll to the top of the page for full-page capture. Try capturing the visible area instead.');
   if(step>0&&actualY>drawnCssY+2)throw new Error('The page scrolled unexpectedly during full-page capture. Try again or capture the visible area.');
   const overlap=step===0?0:Math.max(0,drawnCssY-actualY);
   const visibleBottom=Math.min(totalHeight,actualY+contentVh);
   const sliceCssH=Math.max(0,visibleBottom-(actualY+overlap));
   if(sliceCssH>0){
    const srcY=Math.floor(overlap*scaleY);
    const destY=Math.floor((actualY+overlap)*scaleY*canvasScale);
    if(srcY>=startVideoH||destY>=canvas.height){
     throw new Error('The browser window changed during full-page capture. Try again.');
    }
    const srcH=Math.max(1,Math.min(startVideoH-srcY,Math.round(sliceCssH*scaleY)));
    const destH=Math.max(1,Math.min(canvas.height-destY,Math.round(sliceCssH*scaleY*canvasScale)));
    ctx.drawImage(video,0,srcY,startVideoW,srcH,0,destY,canvas.width,destH);
    drawnCssY=Math.max(drawnCssY,visibleBottom);
   }
   hideRepeatedChrome();
   if(drawnCssY>=totalHeight||(step>0&&actualY<=prevActualY))break;
   prevActualY=actualY;
   targetY=drawnCssY;
  }
  if(drawnCssY<=0)throw new Error('Could not capture the full page. Try capturing the visible area instead.');
  const finalCssH=Math.max(contentVh,Math.min(totalHeight,drawnCssY));
  const finalPxH=Math.max(1,Math.min(canvas.height,Math.round(finalCssH*scaleY*canvasScale)));
  let sourceCanvas:HTMLCanvasElement=canvas;
  if(finalPxH<canvas.height){
   const cropped=document.createElement('canvas');
   cropped.width=canvas.width;cropped.height=finalPxH;
   const croppedCtx=cropped.getContext('2d');
   if(!croppedCtx)throw new Error('Could not read the tab screenshot. Try again.');
   croppedCtx.drawImage(canvas,0,0,canvas.width,finalPxH,0,0,canvas.width,finalPxH);
   sourceCanvas=cropped;
  }
  const screenshot=encode(sourceCanvas,sourceCanvas.width,sourceCanvas.height);
  return {screenshot,viewport:{width:Math.min(20000,Math.round(vw)),height:Math.min(20000,Math.round(finalCssH)),scrollX:Math.max(0,Math.round(origScrollX)),scrollY:0}};
 }finally{
  window.clearTimeout(timer);
  for(const item of hiddenChrome){
   if(item.opacity)item.el.style.setProperty('opacity',item.opacity,item.opacityPrio);
   else item.el.style.removeProperty('opacity');
   if(item.visibility)item.el.style.setProperty('visibility',item.visibility,item.visibilityPrio);
   else item.el.style.removeProperty('visibility');
   if(item.transition)item.el.style.setProperty('transition',item.transition,item.transitionPrio);
   else item.el.style.removeProperty('transition');
  }
  if(scrolled){
   window.scrollTo({left:origScrollX,top:origScrollY,behavior:'instant'});
  }
  stream?.getTracks().forEach(track=>track.stop());
  video.srcObject=null;
  host.style.visibility='';
  devices.setCaptureHandleConfig({});
 }
}
