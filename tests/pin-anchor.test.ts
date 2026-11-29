import test from 'node:test';
import assert from 'node:assert/strict';
import {findPinAnchor,selectorForPin} from '../extension/src/pin-anchor';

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
