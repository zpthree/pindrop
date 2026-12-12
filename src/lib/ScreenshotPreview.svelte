<script lang="ts">
 import { dismissBackdrop } from '#lib/app/dismiss-backdrop.ts';
 import PinRectangle from './PinRectangle.svelte';
 import type {PinPosition} from './pin-selection';
 import {peekPin} from '#lib/peek-pin.ts';
 import {searchSelect} from '#lib/search-select.ts';
 import {onMount} from 'svelte';
 export let src:string;
 export let number:number|string=1;
 export let position:PinPosition|null=null;
 let image:HTMLImageElement,marker:HTMLButtonElement,modalMarker:HTMLButtonElement,dialog:HTMLDialogElement;
 let fullSize=false,stageWidth=0,stageHeight=0;
 $: expandedWidth=fullSize?width:Math.min(width,Math.max(1,stageWidth-48),Math.max(1,stageHeight-48)*(width/height||1));
 let width=0,height=0,color='#e5484d';
 const colors=[{value:'#e5484d',label:'Red'},{value:'#e5a000',label:'Amber'},{value:'#2563eb',label:'Blue'},{value:'#176e57',label:'Green'}];
 onMount(()=>{if(image.complete&&image.naturalWidth)measure();try{const saved=localStorage.getItem('fieldnotes-screenshot-pin-color');if(colors.some(option=>option.value===saved))color=saved!;}catch{}});
 function rememberColor(){try{localStorage.setItem('fieldnotes-screenshot-pin-color',color);}catch{}}
 function measure(){width=image.naturalWidth;height=image.naturalHeight;}
 function pulse(pin?:HTMLButtonElement){
  for(const animation of pin?.getAnimations({subtree:true})||[]){
   if(animation instanceof CSSAnimation&&animation.animationName.endsWith('pin-pulse')){animation.currentTime=0;animation.play();}
  }
 }
 function locate(){const pin=dialog?.open?modalMarker:marker;pulse(pin);pin?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center',inline:'nearest'});}
 function open(){fullSize=false;dialog.showModal();pulse(modalMarker);}
 function close(){dialog.close();}
</script>

<section class="screenshot-preview" aria-label="Feedback screenshot">
 {#if position}<div class="screenshot-tools">
  <label>Pin color<select use:searchSelect={color} bind:value={color} onchange={rememberColor}>{#each colors as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
  <button type="button" class="secondary" onclick={locate}>Locate pin</button>
 </div>{/if}
 <div class="screenshot-frame" style:width={width&&height?`min(${width}px, ${width/height*60}dvh, ${width/height*640}px)`:undefined}>
  <button type="button" class="image-trigger" aria-label="Open screenshot" aria-haspopup="dialog" onclick={open}>
   <img bind:this={image} onload={measure} class="screenshot" src={src} alt="Captured viewport"/>
  </button>
  {#if position}<PinRectangle {position} {color}/>
   <button use:peekPin bind:this={marker} type="button" class="screenshot-pin" aria-label="Feedback pin" title="Drag aside to peek underneath" style:left={position.x*100+'%'} style:top={position.y*100+'%'} style:--pin-color={color} onclick={locate}>{number}</button>
  {/if}
 </div>
</section>
<dialog bind:this={dialog} class="screenshot-dialog" aria-labelledby="screenshot-heading" use:dismissBackdrop={close}>
 <div class="modal-layout">
  <header><h2 id="screenshot-heading">Screenshot</h2>
  <div class="screenshot-tools modal-tools">
   {#if position}<label><span class="color-label">Pin color</span><select aria-label="Pin color" use:searchSelect={color} bind:value={color} onchange={rememberColor}>{#each colors as option}<option value={option.value}>{option.label}</option>{/each}</select></label><button type="button" class="secondary" onclick={locate}>Locate pin</button>{/if}
   <button type="button" class="secondary" aria-pressed={fullSize} onclick={()=>fullSize=!fullSize}>{fullSize?'Fit to window':'Full size'}</button>
  </div>
   <button type="button" class="modal-close secondary" aria-label="Close screenshot" onclick={close}><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
  </header>
  <div class="modal-stage" bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
   <div class="screenshot-frame modal-frame" style:width={expandedWidth>0?expandedWidth+'px':undefined}>
    <img onload={measure} class="screenshot" src={src} alt="Expanded feedback screenshot"/>
    {#if position}<PinRectangle {position} {color}/><button use:peekPin bind:this={modalMarker} type="button" class="screenshot-pin" aria-label="Feedback pin" title="Drag aside to peek underneath" style:left={position.x*100+'%'} style:top={position.y*100+'%'} style:--pin-color={color} onclick={locate}>{number}</button>{/if}
   </div>
  </div>
 </div>
</dialog>

<style>
 .screenshot-preview{margin:24px 0}.screenshot-tools{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:14px}.secondary{background:var(--fn-surface);color:var(--fn-body);border:1px solid var(--fn-border);padding:7px 10px;font-size:12px}.screenshot-tools label{display:flex;align-items:center;gap:8px;font-size:12px;margin:0;white-space:nowrap;flex-shrink:0}.screenshot-tools select{width:auto;padding:6px 9px;font-size:12px}.screenshot-frame{position:relative;max-width:100%;line-height:0;border-radius:var(--fn-radius);box-shadow:0 0 0 1px var(--fn-border)}.image-trigger{display:block;width:100%;padding:0;margin:0;border:0;background:transparent;border-radius:var(--fn-radius);cursor:zoom-in}.image-trigger:focus-visible{outline:3px solid var(--fn-focus);outline-offset:3px}.screenshot{display:block;width:100%;height:auto;border-radius:var(--fn-radius)}.screenshot-pin{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;width:28px;height:28px;padding:0;margin:0;border:2px solid white;border-radius:50%;background:var(--pin-color);color:white;font:700 12px/1 system-ui;box-shadow:0 1px 6px #0006;isolation:isolate;z-index:1}.screenshot-pin::before{content:'';position:absolute;inset:-2px;border:2px solid var(--pin-color);border-radius:50%;animation:pin-pulse 1.2s ease-out 3 forwards;pointer-events:none}.screenshot-pin:focus-visible{outline:3px solid var(--pin-color);outline-offset:4px}
 .screenshot-dialog{width:min(96vw,1600px);height:92dvh;max-width:96vw;max-height:92dvh;padding:0;border:1px solid var(--fn-border);border-radius:var(--fn-radius);background:var(--fn-surface);color:var(--fn-ink);box-shadow:0 20px 80px #0005;overflow:hidden}.screenshot-dialog::backdrop{background:#0009;backdrop-filter:blur(3px)}.modal-layout{display:flex;flex-direction:column;height:100%;min-height:0}.screenshot-dialog header{display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:12px;padding:8px 12px;margin:0;flex-shrink:0;border-bottom:1px solid var(--fn-border)}.screenshot-dialog header h2{font-size:14px;margin:0;padding:0;white-space:nowrap}.modal-close{display:grid;place-items:center;width:32px;height:32px;padding:6px;flex-shrink:0}.modal-close svg{width:20px;height:20px}.modal-tools{padding:0;margin:0 0 0 auto;flex-wrap:nowrap;min-width:0;overflow-x:auto}.modal-tools button{white-space:nowrap;flex-shrink:0}.modal-tools :global(.fn-select){min-height:32px;padding-top:5px;padding-bottom:5px}.modal-stage{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:24px;background:var(--fn-canvas)}.modal-frame{max-width:none;margin:0 auto}.modal-frame .screenshot{border-radius:var(--fn-radius)}
 @media(max-width:600px){.screenshot-dialog header{gap:6px;padding:6px 8px}.screenshot-dialog header h2,.color-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.modal-tools{margin-left:0;flex:1;gap:6px}}
 @keyframes pin-pulse{from{transform:scale(1);opacity:.9}to{transform:scale(2.4);opacity:0}}
 @media(prefers-reduced-motion:reduce){.screenshot-pin::before{animation:none;inset:-6px}}
</style>
