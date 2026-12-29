import test from 'node:test';
import assert from 'node:assert/strict';
import {findPinAnchor,selectorForPin} from '../src/lib/pin-anchor';
import {selectArea,viewportPin} from '../src/lib/pin-selection';
import {issueLocationUrl,readIssueLocation} from '../src/lib/issue-location';
import {pinInput,pdfPinInput,screenshotPinInput} from '../src/lib/server/policy';

function element(tag:string,text:string,visible=true){
 return {tagName:tag,textContent:text,getBoundingClientRect:()=>({width:visible?100:0,height:visible?30:0})} as Element;
}
const excluded={contains:()=>false} as unknown as Element;
const root=(selectors:Record<string,Element[]>)=>({querySelectorAll:(selector:string)=>selectors[selector]||[]}) as unknown as Document;
const pin={selector:'html > body:nth-child(2) > button:nth-child(3)',signature:'BUTTON:Send feedback'};

test('existing pins recover when inserted siblings invalidate their saved path',()=>{
 const intended=element('BUTTON','Send feedback'),other=element('BUTTON','Cancel');
 assert.equal(findPinAnchor(root({[pin.selector]:[other],BUTTON:[other,intended]}),pin,excluded),intended);
});
test('text whitespace differences do not unanchor an otherwise matching element',()=>{
 const intended=element('BUTTON','Send\n   feedback');
 assert.equal(findPinAnchor(root({[pin.selector]:[intended]}),pin,excluded),intended);
});
test('responsive hidden copies do not make a unique visible match ambiguous',()=>{
 const hidden=element('BUTTON','Send feedback',false),visible=element('BUTTON','Send feedback');
 assert.equal(findPinAnchor(root({[pin.selector]:[hidden],BUTTON:[hidden,visible]}),pin,excluded),visible);
});
test('recovery refuses repeated labels, changed text, and empty text',()=>{
 assert.equal(findPinAnchor(root({BUTTON:[element('BUTTON','Send feedback'),element('BUTTON','Send feedback')]}),pin,excluded),null);
 assert.equal(findPinAnchor(root({BUTTON:[element('BUTTON','Different content')]}),pin,excluded),null);
 assert.equal(findPinAnchor(root({DIV:[element('DIV','')]}),{selector:'#missing',signature:'DIV:'},excluded),null);
});
test('legacy pins without signatures still require their original unique selector',()=>{
 const target=element('DIV','');
 assert.equal(findPinAnchor(root({'#target':[target]}),{selector:'#target'},excluded),target);
 assert.equal(findPinAnchor(root({DIV:[target]}),{selector:'#missing'},excluded),null);
});
test('extension UI is excluded from recovery',()=>{
 const target=element('BUTTON','Send feedback');
 assert.equal(findPinAnchor(root({BUTTON:[target]}),pin,{contains:(node:Element)=>node===target} as Element),null);
});
test('new paths use same-tag sibling position so other element types can be inserted',()=>{
 const html={tagName:'HTML'} as Element;
 const body={tagName:'BODY',id:'',getAttribute:()=>null,parentElement:html} as unknown as Element;
 const button={tagName:'BUTTON',id:'',getAttribute:()=>null,parentElement:body} as unknown as Element;
 Object.assign(html,{children:[body]});Object.assign(body,{children:[{tagName:'DIV'},button]});
 const document={documentElement:html} as Document;
 assert.equal(selectorForPin(button,document),'html > body:nth-of-type(1) > button:nth-of-type(1)');
});

test('area pins round trip through page links, PDF positions and viewport capture',()=>{
 const area={x:.25,y:.5,width:.5,height:.25};
 const pin={selector:'#target',signature:'BUTTON:Save',scrollContent:true as const,...area};
 assert.deepEqual(pinInput(pin),pin);
 assert.deepEqual(readIssueLocation(new URL(issueLocationUrl('https://example.test',pin,3)).hash),{...pin,feedbackNumber:3});
 const id='a'.repeat(24);
 const withEmail=issueLocationUrl('https://example.test',pin,3,{projectId:id,reportId:id,email:' User+Tag@Example.Test '});
 assert.deepEqual(readIssueLocation(new URL(withEmail).hash),{...pin,feedbackNumber:3,projectId:id,reportId:id,email:'user+tag@example.test'});
 const withoutEmail=issueLocationUrl('https://example.test',pin,3,{projectId:id,reportId:id});
 assert.equal('email' in (readIssueLocation(new URL(withoutEmail).hash) as Record<string,unknown>),false);
 const blankEmail=issueLocationUrl('https://example.test',pin,3,{projectId:id,reportId:id,email:'   '});
 assert.deepEqual(readIssueLocation(new URL(blankEmail).hash),{...pin,feedbackNumber:3,projectId:id,reportId:id});
 assert.deepEqual(
  readIssueLocation('#fieldnotes-pin='+encodeURIComponent(JSON.stringify({selector:'#target',x:.5,y:.5,email:'not-an-email'}))),
  {selector:'#target',x:.5,y:.5}
 );
 const pdf={...area,pageNumber:2,documentId:'a'.repeat(64)};
 assert.deepEqual(pdfPinInput(pdf),pdf);
 assert.deepEqual(screenshotPinInput(pdf),area);
 const rect={left:100,top:50,width:400,height:200} as DOMRect;
 assert.deepEqual(viewportPin(rect,pin,{width:800,height:500}),{x:.25,y:.3,width:.25,height:.1});
 assert.throws(()=>viewportPin(rect,pin,{width:300,height:500}),/entire selection/);
});
test('selection bounds must have two positive dimensions inside the anchor',()=>{
 for(const dims of [{width:.5},{height:.1},{width:0,height:.2},{width:.51,height:.1},{height:Infinity,width:.2}]){
  const pin={selector:'#target',x:.5,y:.5,...dims};
  assert.throws(()=>pinInput(pin),/selection bounds/);
  assert.throws(()=>screenshotPinInput(pin),/selection bounds/);
 }
});

test('dragging to a fractional right or bottom edge stays anchored to the media surface',t=>{
 class Surface extends EventTarget {
  parentElement:Surface|null=null;
  hasPointerCapture(){return false;}
  getBoundingClientRect(){return {left:0,top:0,width:10.4,height:10.4,right:10.4,bottom:10.4};}
 }
 const globals={
  window:new EventTarget(),Element:Surface,HTMLElement:Surface,Document:class {},
  document:{createElement:()=>({style:{},remove(){}})},getComputedStyle:()=>({})
 };
 Object.assign(globalThis,globals);
 t.after(()=>{for(const key of Object.keys(globals))Reflect.deleteProperty(globalThis,key);});
 const surface=new Surface();
 surface.parentElement=new Surface();
 const node=surface as unknown as HTMLElement;
 const selections:Element[]=[];
 const selection=selectArea(node,node,()=>true,(target)=>selections.push(target),'red');
 // 2.3 + (10.4 - 2.3) rounds above 10.4.
 for(const [x,y] of [[12,8],[8,12],[12,12]]){
  for(const [type,clientX,clientY] of [['pointerdown',2.3,2.3],['pointerup',x,y]] as const){
   surface.dispatchEvent(Object.assign(new Event(type),{pointerId:1,isPrimary:true,button:0,clientX,clientY}));
  }
 }
 selection.destroy();
 assert.equal(selections.length,3);
 for(const anchor of selections)assert.equal(anchor,node);
});
