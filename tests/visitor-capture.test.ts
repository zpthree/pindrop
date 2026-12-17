import {test} from 'node:test';
import assert from 'node:assert/strict';
import {feedbackPng} from '../src/lib/feedback-image.js';
import {captureViewport} from '../src/lib/visitor-capture.js';

function withMockDocument(createElement:(tag:string)=>any,fn:()=>void|Promise<void>){
 const prevDoc=(globalThis as any).document;
 (globalThis as any).document={createElement};
 const restore=()=>{(globalThis as any).document=prevDoc;};
 try{
  const result=fn();
  if(result&&typeof (result as Promise<void>).finally==='function'){
   return (result as Promise<void>).finally(restore);
  }
  restore();
 }catch(err){
  restore();
  throw err;
 }
}

test('feedbackPng scales tall images within 2048x8192 and retries when over 2 MB',()=>{
 const attempts:Array<{width:number;height:number}>=[];
 withMockDocument((tag:string)=>{
  assert.equal(tag,'canvas');
  return {
   width:0,
   height:0,
   getContext(kind:string){
    assert.equal(kind,'2d');
    return {drawImage(){}};
   },
   toDataURL(type:string){
    assert.equal(type,'image/png');
    attempts.push({width:this.width,height:this.height});
    return 'data:image/png;base64,ok';
   }
  };
 },()=>{
  // Tall image exceeding 8192px height is capped by 8192/12000 while keeping aspect ratio.
  const shot1=feedbackPng({} as CanvasImageSource,2000,12000);
  assert.equal(shot1,'data:image/png;base64,ok');
  assert.deepEqual(attempts.at(-1),{width:Math.round(2000*(8192/12000)),height:8192});

  // Tall image within 2048x8192 is not downscaled.
  feedbackPng({} as CanvasImageSource,1280,6000);
  assert.deepEqual(attempts.at(-1),{width:1280,height:6000});

  // Wide image exceeding 2048px width is capped by 2048/width.
  feedbackPng({} as CanvasImageSource,4096,2000);
  assert.deepEqual(attempts.at(-1),{width:2048,height:1000});

  assert.throws(()=>feedbackPng({} as CanvasImageSource,0,100),/Could not read the screenshot/);
 });

 // Size retry loop: first 2 attempts exceed 2796226 chars, 3rd succeeds at 0.75^2 scale.
 const retryWidths:number[]=[];
 withMockDocument(()=>({
  width:0,
  height:0,
  getContext(){return {drawImage(){}};},
  toDataURL(){
   retryWidths.push(this.width);
   if(retryWidths.length<3)return 'data:image/png;base64,'+'A'.repeat(2796220);
   return 'data:image/png;base64,small';
  }
 }),()=>{
  const shot=feedbackPng({} as CanvasImageSource,1000,2000);
  assert.equal(shot,'data:image/png;base64,small');
  assert.deepEqual(retryWidths,[1000,750,563]);
 });

 // Fails after 10 oversized attempts.
 withMockDocument(()=>({
  width:0,
  height:0,
  getContext(){return {drawImage(){}};},
  toDataURL(){return 'data:image/png;base64,'+'A'.repeat(2796220);}
 }),()=>{
  assert.throws(()=>feedbackPng({} as CanvasImageSource,1000,2000),/2 MB upload limit/);
 });

 // Null 2d context throws cleanly.
 withMockDocument(()=>({
  width:0,
  height:0,
  getContext(){return null;}
 }),()=>{
  assert.throws(()=>feedbackPng({} as CanvasImageSource,800,600),/Could not read the screenshot/);
 });
});

class MockStyle{
 private map=new Map<string,{value:string;priority:string}>();
 visibility='';
 constructor(initial?:Record<string,[string,string?]>){
  if(initial){
   for(const [k,[v,p]] of Object.entries(initial))this.map.set(k,{value:v,priority:p||''});
  }
 }
 getPropertyValue(name:string){return this.map.get(name)?.value??'';}
 getPropertyPriority(name:string){return this.map.get(name)?.priority??'';}
 setProperty(name:string,value:string,priority=''){this.map.set(name,{value,priority});}
 removeProperty(name:string){this.map.delete(name);}
}

class MockHTMLElement{
 style:MockStyle;
 isConnected=true;
 constructor(
  public computed:{position:string;display?:string;visibility?:string;opacity?:string},
  public rectFn:()=>({top:number;left:number;width:number;height:number}),
  initialStyle?:Record<string,[string,string?]>
 ){
  this.style=new MockStyle(initialStyle);
 }
 contains(other:unknown){return other===this;}
 getBoundingClientRect(){return this.rectFn();}
}

class MockSVGElement extends MockHTMLElement{}

async function withMockBrowser(
 opts:{
  innerWidth:number;
  innerHeight:number;
  clientHeight?:number;
  scrollHeight:number;
  initialScrollX?:number;
  initialScrollY?:number;
  videoWidth?:number;
  videoHeight?:number;
  elements?:Array<MockHTMLElement|MockSVGElement>;
  onScrollTo?:(opts:{left:number;top:number;behavior:string},state:{scrollX:number;scrollY:number})=>void;
  onStep?:(step:number,state:{innerWidth:number;innerHeight:number;videoWidth:number;videoHeight:number;track:any})=>void;
  useRvfc?:boolean;
 },
 fn:(ctx:{host:MockHTMLElement;scrollCalls:Array<{left:number;top:number;behavior:string}>;drawCalls:Array<number[]>;canvases:any[];track:any})=>Promise<void>
){
 const saved:Record<string,PropertyDescriptor|undefined>={};
 const setGlobal=(key:string,value:any)=>{
  if(!(key in saved))saved[key]=Object.getOwnPropertyDescriptor(globalThis,key);
  Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
 };
 const state={
  innerWidth:opts.innerWidth,
  innerHeight:opts.innerHeight,
  scrollX:opts.initialScrollX??0,
  scrollY:opts.initialScrollY??0,
  videoWidth:opts.videoWidth??opts.innerWidth,
  videoHeight:opts.videoHeight??opts.innerHeight,
  step:0
 };
 const scrollCalls:Array<{left:number;top:number;behavior:string}>=[];
 const drawCalls:Array<number[]>=[];
 const canvases:any[]=[];
 let captureHandle='';
 const trackListeners=new Map<string,Set<()=>void>>();
 const track:any={
  readyState:'live',
  getCaptureHandle(){return {handle:captureHandle};},
  stop(){this.readyState='ended';},
  addEventListener(type:string,cb:()=>void){
   if(!trackListeners.has(type))trackListeners.set(type,new Set());
   trackListeners.get(type)!.add(cb);
  },
  removeEventListener(type:string,cb:()=>void){trackListeners.get(type)?.delete(cb);},
  emit(type:string){
   if(type==='ended')this.readyState='ended';
   for(const cb of [...(trackListeners.get(type)??[])])cb();
  }
 };
 const host=new MockHTMLElement({position:'fixed'},()=>({top:0,left:0,width:100,height:100}));
 const elements=opts.elements??[];
 const win:any={
  setTimeout:globalThis.setTimeout.bind(globalThis),
  clearTimeout:globalThis.clearTimeout.bind(globalThis),
  scrollTo(arg:any){
   scrollCalls.push(arg);
   if(opts.onScrollTo){
    opts.onScrollTo(arg,state);
   }else{
    state.scrollX=arg.left;
    state.scrollY=Math.min(Math.max(0,arg.top),Math.max(0,opts.scrollHeight-(opts.clientHeight??opts.innerHeight)));
   }
   setGlobal('scrollX',state.scrollX);
   setGlobal('scrollY',state.scrollY);
   state.step++;
   if(opts.onStep){
    opts.onStep(state.step,Object.assign(state,{track}));
    setGlobal('innerWidth',state.innerWidth);
    setGlobal('innerHeight',state.innerHeight);
   }
  }
 };
 win.top=win;

 setGlobal('window',win);
 setGlobal('innerWidth',state.innerWidth);
 setGlobal('innerHeight',state.innerHeight);
 setGlobal('scrollX',state.scrollX);
 setGlobal('scrollY',state.scrollY);
 setGlobal('location',{origin:'https://site.test'});
 setGlobal('HTMLElement',MockHTMLElement);
 setGlobal('SVGElement',MockSVGElement);
 setGlobal('getComputedStyle',(el:MockHTMLElement)=>({
  position:el.computed.position,
  display:el.computed.display??'block',
  visibility:el.computed.visibility??'visible',
  opacity:el.computed.opacity??'1'
 }));
 setGlobal('requestAnimationFrame',(cb:()=>void)=>globalThis.setTimeout(cb,0));
 setGlobal('cancelAnimationFrame',(id:any)=>globalThis.clearTimeout(id));
 setGlobal('navigator',{
  mediaDevices:{
   setCaptureHandleConfig(cfg:{handle?:string}){captureHandle=cfg.handle??'';},
   async getDisplayMedia(){return {getVideoTracks:()=>[track],getTracks:()=>[track]};}
  }
 });
 setGlobal('document',{
  documentElement:{scrollHeight:opts.scrollHeight,clientHeight:opts.clientHeight??opts.innerHeight},
  body:{scrollHeight:opts.scrollHeight},
  querySelectorAll(){return [host,...elements];},
  createElement(tag:string){
   if(tag==='video'){
    const v:any={
     muted:false,
     playsInline:false,
     srcObject:null,
     get videoWidth(){return state.videoWidth;},
     get videoHeight(){return state.videoHeight;},
     async play(){}
    };
    if(opts.useRvfc!==false){
     v.requestVideoFrameCallback=(cb:()=>void)=>globalThis.setTimeout(cb,0);
     v.cancelVideoFrameCallback=(id:any)=>globalThis.clearTimeout(id);
    }
    return v;
   }
   const canvas:any={
    width:0,
    height:0,
    getContext(){
     return {
      drawImage(_src:any,...args:number[]){drawCalls.push(args);}
     };
    }
   };
   canvases.push(canvas);
   return canvas;
  }
 });

 try{
  await fn({host,scrollCalls,drawCalls,canvases,track});
 }finally{
  for(const [key,desc] of Object.entries(saved)){
   if(desc)Object.defineProperty(globalThis,key,desc);
   else delete (globalThis as any)[key];
  }
 }
}

test('captureViewport full mode stitches with instant scroll, hides/restores fixed and stuck sticky chrome, and preserves origScrollX',async()=>{
 const fixedHeader=new MockHTMLElement({position:'fixed'},()=>({top:0,left:0,width:1000,height:60}),{opacity:['0.9','important']});
 const fixedSvg=new MockSVGElement({position:'fixed'},()=>({top:10,left:900,width:40,height:40}));
 let stickyTop=900;
 const stickyBelowFold=new MockHTMLElement({position:'sticky'},()=>({top:stickyTop,left:0,width:1000,height:50}));

 await withMockBrowser({
  innerWidth:1000,
  innerHeight:800,
  clientHeight:780, // simulates 20px horizontal scrollbar
  scrollHeight:2000,
  initialScrollX:15,
  initialScrollY:300,
  videoWidth:2000,
  videoHeight:1600,
  elements:[fixedHeader,fixedSvg,stickyBelowFold],
  onStep(step){
   // On step 1 (scrollY=0), stickyBelowFold is still below the fold (top=900).
   // On step 2 (scrollY=780), stickyBelowFold becomes stuck at top=0.
   stickyTop=step>=2?0:900;
  }
 },async({host,scrollCalls,canvases})=>{
  const encoded:Array<{w:number;h:number}>=[];
  const encode=((_src:any,w:number,h:number)=>{encoded.push({w,h});return 'data:image/png;base64,stitched';}) as any;
  const result=await captureViewport(null,null,host as any,()=>true,encode,(()=>({x:0,y:0})) as any,()=>{},(()=>({left:0,top:0,width:1,height:1,clipped:false})) as any,'full');

  assert.equal(result.screenshot,'data:image/png;base64,stitched');
  assert.deepEqual(result.viewport,{width:1000,height:2000,scrollX:15,scrollY:0});
  // All scrollTo calls use instant behavior and restore original scroll in finally.
  assert.ok(scrollCalls.every(c=>c.behavior==='instant'));
  assert.deepEqual(scrollCalls[0],{left:15,top:0,behavior:'instant'});
  assert.deepEqual(scrollCalls.at(-1),{left:15,top:300,behavior:'instant'});
  // Stitching canvas is capped to 2048x8192.
  assert.ok(canvases[0].width<=2048&&canvases[0].height<=8192);
  assert.equal(encoded.length,1);
  // Inline styles and !important priority were restored in finally.
  assert.equal(fixedHeader.style.getPropertyValue('opacity'),'0.9');
  assert.equal(fixedHeader.style.getPropertyPriority('opacity'),'important');
  assert.equal(fixedHeader.style.getPropertyValue('visibility'),'');
  assert.equal(fixedHeader.style.getPropertyValue('transition'),'');
  assert.equal(fixedSvg.style.getPropertyValue('opacity'),'');
  assert.equal(stickyBelowFold.style.getPropertyValue('opacity'),'');
  assert.equal(host.style.visibility,'');
 });
});

test('captureViewport full mode aborts cleanly on scroll mismatch, resize, cancel, and track ended',async()=>{
 const noopEncode=(()=>'data:image/png;base64,x') as any;
 const noopProj=(()=>({x:0,y:0})) as any;
 const noopScroll=()=>{};
 const noopMeasure=(()=>({left:0,top:0,width:1,height:1,clipped:false})) as any;

 // 1. Failed to scroll to top on step 0.
 await withMockBrowser({
  innerWidth:1000,innerHeight:800,scrollHeight:2000,
  onScrollTo(_arg,state){state.scrollY=50;}
 },async({host})=>{
  await assert.rejects(
   ()=>captureViewport(null,null,host as any,()=>true,noopEncode,noopProj,noopScroll,noopMeasure,'full'),
   /Could not scroll to the top/
  );
 });

 // 2. Gap created by unexpected scroll on step > 0.
 await withMockBrowser({
  innerWidth:1000,innerHeight:800,scrollHeight:3000,
  onScrollTo(arg,state){state.scrollY=arg.top===0?0:arg.top+200;}
 },async({host})=>{
  await assert.rejects(
   ()=>captureViewport(null,null,host as any,()=>true,noopEncode,noopProj,noopScroll,noopMeasure,'full'),
   /scrolled unexpectedly/
  );
 });

 // 3. Browser window resized mid-capture.
 await withMockBrowser({
  innerWidth:1000,innerHeight:800,scrollHeight:2400,
  onStep(step,state){if(step===2)state.innerWidth=900;}
 },async({host})=>{
  await assert.rejects(
   ()=>captureViewport(null,null,host as any,()=>true,noopEncode,noopProj,noopScroll,noopMeasure,'full'),
   /resized during full-page capture/
  );
 });

 // 4. Cancelled via AbortController.
 await withMockBrowser({
  innerWidth:1000,innerHeight:800,scrollHeight:2400
 },async({host})=>{
  const controller=new AbortController();
  controller.abort();
  await assert.rejects(
   ()=>captureViewport(null,null,host as any,()=>true,noopEncode,noopProj,noopScroll,noopMeasure,'full',controller.signal),
   /Capture cancelled/
  );
 });

 // 5. Track ends mid-capture.
 await withMockBrowser({
  innerWidth:1000,innerHeight:800,scrollHeight:2400,
  onStep(step,state){if(step===1)globalThis.setTimeout(()=>state.track.emit('ended'),10);}
 },async({host})=>{
  await assert.rejects(
   ()=>captureViewport(null,null,host as any,()=>true,noopEncode,noopProj,noopScroll,noopMeasure,'full'),
   /Tab sharing ended/
  );
 });
});
