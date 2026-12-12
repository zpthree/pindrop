import type {PinPosition} from './pin-selection';
type Pin = {selector:string;signature?:string};
export type PagePin = PinPosition & {selector:string;signature:string};

export function pinForPosition(target:Element,selector:string,rect:DOMRect,input:MouseEvent|PinPosition):PagePin {
 const clamp=(value:number)=>Math.max(0,Math.min(1,value));
 const position='clientX' in input?{x:clamp((input.clientX-rect.left)/rect.width),y:clamp((input.clientY-rect.top)/rect.height)}:input;
 return {selector,...position,signature:target.tagName+':'+(target.textContent||'').trim().slice(0,120)};
}

export function findPinAnchor(root:Document,pin:Pin,excluded:Element):Element|null {
 const normalized=(value:string)=>value.replace(/\s+/g,' ').trim();
 const signature=(target:Element)=>target.tagName+':'+(target.textContent||'').trim().slice(0,120);
 const visible=(target:Element)=>{
  if(target===excluded||excluded.contains(target))return false;
  const rect=target.getBoundingClientRect();return rect.width>0&&rect.height>0;
 };
 const matches=(target:Element)=>!pin.signature||normalized(signature(target))===normalized(pin.signature);
 try {
  const direct=root.querySelectorAll(pin.selector);
  if(direct.length===1&&visible(direct[0])&&matches(direct[0]))return direct[0];
 }catch{/* An obsolete selector can still have a usable text signature. */}
 // Recover old positional selectors only when nonempty text identifies one
 // visible element of the same type. Never guess between repeated labels.
 const saved=/^([A-Z][A-Z0-9-]*):([\s\S]+)$/.exec(pin.signature||'');
 if(!saved||!normalized(saved[2]))return null;
 const candidates=Array.from(root.querySelectorAll(saved[1])).filter(target=>visible(target)&&matches(target));
 return candidates.length===1?candidates[0]:null;
}

export function selectorForPin(target:Element,root:Document=document):string {
 let suffixLength=0;
 const unique=(selector:string)=>selector.length+suffixLength<=1000&&root.querySelectorAll(selector).length===1;
 const stable=(node:Element)=>{
  if(node.id){const selector='#'+CSS.escape(node.id);if(unique(selector))return selector;}
  for(const name of ['data-testid','data-test','data-qa','name','aria-label']){
   const value=node.getAttribute(name);if(!value)continue;
   const selector=node.tagName.toLowerCase()+'['+name+'="'+CSS.escape(value)+'"]';
   if(unique(selector))return selector;
  }
  return null;
 };
 const parts:string[]=[];let node:Element|null=target;
 while(node&&node!==root.documentElement){
  const prefix=stable(node);if(prefix)return [prefix,...parts].join(' > ');
  const parent:Element|null=node.parentElement;if(!parent)break;
  const siblings=Array.from(parent.children).filter(child=>child.tagName===node!.tagName);
  parts.unshift(node.tagName.toLowerCase()+':nth-of-type('+(siblings.indexOf(node)+1)+')');
  suffixLength+=parts[0].length+3; // Include the ' > ' separator before this part.
  node=parent;
 }
 return [root.documentElement.tagName.toLowerCase(),...parts].join(' > ');
}
