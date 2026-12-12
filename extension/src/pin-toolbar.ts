import glyph from '../../src/lib/pindrop.svg?raw';
import {icons} from './icons';

export function pinToolbar(actions:{settings:()=>void;close:()=>void;drop:()=>void;toggle:()=>void}){
 const toolbar=document.createElement('div');
 toolbar.className='pindrop-toolbar';
 toolbar.setAttribute('role','group');toolbar.setAttribute('aria-label','pindrop');
 const brand=document.createElement('span');brand.innerHTML=glyph;brand.append('pindrop');
 function control(label:string,action:()=>void,icon?:string){
  const button=document.createElement('button');button.type='button';button.onclick=action;
  if(icon){
   button.innerHTML=icon;button.title=label;button.setAttribute('aria-label',label);
  }else button.textContent=label;
  return button;
 }
 const header=document.createElement('div');
 header.append(brand,control('Settings',actions.settings,icons.settings),control('Close',actions.close,icons.close));
 const row=document.createElement('div');
 const drop=control('Drop pin',actions.drop),togglePins=control('Show pins',actions.toggle);
 drop.className='drop-pin';row.append(drop,togglePins);
 const hint=document.createElement('div');hint.className='toolbar-hint';hint.setAttribute('role','status');
 toolbar.append(header,row,hint);
 return {toolbar,drop,togglePins,hint};
}
