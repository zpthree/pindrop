<script lang="ts">
 import { dismissBackdrop } from '#lib/app/dismiss-backdrop.ts';
 import InstanceId from './InstanceId.svelte';
 import PinRectangle from './PinRectangle.svelte';
 import type {PinPosition} from './pin-selection';
 import type {FileScreenshotSource} from './file-feedback';
 import {peekPin} from '#lib/peek-pin.ts';
 import {searchSelect} from '#lib/search-select.ts';
 import {onMount, tick} from 'svelte';
 import {formatDate} from '#lib/app/feedback.ts';
 import ScreenshotCapture from '#lib/app/ScreenshotCapture.svelte';
 import ScreenshotComparison from './ScreenshotComparison.svelte';

 type Screenshot = {version:number; authorId:string; createdAt:string; screenshotPin:PinPosition|null; screenshotSource?:FileScreenshotSource};
 export let reportId:string;
 export let number:number|string=1;
 export let screenshots:Screenshot[];
 export let person:(id:string)=>string;
 export let issueUrl:string|null;
 export let projectId:string;
 export let widgetEnabled:boolean;
 export let fileViewerHref='';
 export let originalSource:FileScreenshotSource|undefined=undefined;
 export let compact=false;
 export let showHistoryButton=false;

 let capture:ScreenshotCapture;
 let comparing=false,split=50,beforeVersion=1;
 $: before=screenshots.find(shot=>shot.version===beforeVersion);
 let version:number|null=null;
 $: selected=screenshots.find(shot=>shot.version===version)??screenshots[0];
 $: selectedIndex=selected?screenshots.findIndex(shot=>shot.version===selected.version):-1;
 $: older=selectedIndex>=0?screenshots[selectedIndex+1]:undefined;
 $: newer=selectedIndex>0?screenshots[selectedIndex-1]:undefined;
 $: oldest=screenshots.at(-1);
 $: src='/api/reports/'+reportId+'/screenshot?version='+selected?.version;
 let failedSrc = '';
 let thumbnailFailed = '';
 $: thumbnail = '/api/reports/'+reportId+'/screenshot?version='+screenshots[0]?.version;
 $: position=comparing || failedSrc === src ? null : selected?.screenshotPin;
 $: hasHistory=screenshots.length>1;

 function sourceLabel(shot:Screenshot,original?:FileScreenshotSource){
  const source=shot.screenshotSource??original;
  return source?'Revision '+source.revisionNumber+(source.pageNumber?' · Page '+source.pageNumber:''):'';
 }

 function compare(){
  comparing=!comparing;
  if(!comparing)return;
  if(!oldest){comparing=false;return;}
  if(selected?.version===oldest.version)version=null;
  beforeVersion=oldest.version;
  split=50;
 }

 function selectVersion(value:number){
  version=value===screenshots[0]?.version?null:value;
 }
 export async function showVersion(value:number){
  comparing=false;
  selectVersion(value);
  await tick();
  await open();
 }

 let image:HTMLImageElement,marker:HTMLButtonElement,modalMarker:HTMLButtonElement,dialog:HTMLDialogElement;
 let dialogOpen=false,fullSize=false,stageWidth=0,stageHeight=0;
 $: if(!selected)dialogOpen=false;
 $: isTallUnpinned=Boolean(width&&height&&height>width*1.5&&!selected?.screenshotPin);
 $: expandedWidth=fullSize?width:isTallUnpinned&&!comparing?Math.min(width,Math.max(1,stageWidth-48)):Math.min(width,Math.max(1,stageWidth-48),Math.max(1,stageHeight-48)*(width/height||1));
 let width=0,height=0,color='#e5484d';
 const colors=[{value:'#e5484d',label:'Red'},{value:'#e5a000',label:'Amber'},{value:'#2563eb',label:'Blue'},{value:'#176e57',label:'Green'}];
 onMount(()=>{if(image?.complete&&image.naturalWidth)measure();try{const saved=localStorage.getItem('fieldnotes-screenshot-pin-color');if(colors.some(option=>option.value===saved))color=saved!;}catch{}});
 function rememberColor(){try{localStorage.setItem('fieldnotes-screenshot-pin-color',color);}catch{}}
 function measure(event?:Event){
  const img=event?.currentTarget??image;
  if(img instanceof HTMLImageElement){width=img.naturalWidth;height=img.naturalHeight;}
 }
 function pulse(pin?:HTMLButtonElement){
  for(const animation of pin?.getAnimations({subtree:true})||[]){
   if(animation instanceof CSSAnimation&&animation.animationName.endsWith('pin-pulse')){animation.currentTime=0;animation.play();}
  }
 }
 function locate(){const pin=dialog?.open?modalMarker:marker;pulse(pin);pin?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'center',inline:'nearest'});}
 async function open(){if(!dialog||dialog.open)return;fullSize=false;dialogOpen=true;dialog.showModal();await tick();if(dialog?.open)pulse(modalMarker);}
 function close(){dialog?.close();}
</script>

{#snippet history()}
 {#if comparing}
  <div class="pair">
   <label>Before
    <select aria-label="Before screenshot" use:searchSelect={beforeVersion} value={beforeVersion}
     onchange={event=>beforeVersion=Number(event.currentTarget.value)}>
     {#each screenshots.filter(shot=>shot.version<selected.version) as shot (shot.version)}
      <option value={shot.version}>V{shot.version}</option>
     {/each}
    </select>
   </label>
   <label>After
    <select aria-label="After screenshot" use:searchSelect={selected.version} value={selected.version}
     onchange={event=>selectVersion(Number(event.currentTarget.value))}>
     {#each screenshots.filter(shot=>shot.version>beforeVersion) as shot (shot.version)}
      <option value={shot.version}>V{shot.version}</option>
     {/each}
    </select>
   </label>
  </div>
 {:else}
 <div class="history">
  <button type="button" class="secondary" aria-label="Older screenshot" title="Older screenshot"
   disabled={!older} onclick={()=>older&&selectVersion(older.version)}>
   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m15 6-6 6 6 6" /></svg>
  </button>
  <select aria-label="Screenshot history" use:searchSelect={selected.version} value={selected.version}
   onchange={event=>selectVersion(Number(event.currentTarget.value))}>
   {#each screenshots as shot, index (shot.version)}
    <option value={shot.version}>Version {shot.version}{index===0?' · Latest':shot.version===1?' · Original':' of '+screenshots.length}</option>
   {/each}
  </select>
  <button type="button" class="secondary" aria-label="Newer screenshot" title="Newer screenshot"
   disabled={!newer} onclick={()=>newer&&selectVersion(newer.version)}>
   <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>
  </button>
 </div>
 {/if}
 <button type="button" class="secondary" aria-pressed={comparing} onclick={compare}>{comparing?'Done':'Compare'}</button>
{/snippet}

{#snippet comparison()}
 {#if comparing && before}
  {#key before.version}
   <ScreenshotComparison src={'/api/reports/'+reportId+'/screenshot?version='+before.version} bind:split/>
  {/key}
 {/if}
{/snippet}

{#snippet pinTools()}
 <label><span class="color-label">Pin color</span><select aria-label="Pin color" use:searchSelect={color} bind:value={color} onchange={rememberColor}>{#each colors as option}<option value={option.value}>{option.label}</option>{/each}</select></label>
 <button type="button" class="secondary" onclick={locate}>Locate pin</button>
{/snippet}

{#if compact && screenshots[0]}
 <button class="current-shot" type="button" aria-haspopup="dialog" onclick={()=>void showVersion(screenshots[0].version)}>
  {#if thumbnailFailed === thumbnail}
   <small>Preview unavailable</small>
  {:else}
   <img src={thumbnail} alt="" onerror={() => thumbnailFailed = thumbnail} />
  {/if}
  <span>Current screenshot<small>{sourceLabel(screenshots[0],originalSource)}</small></span>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
   <path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5"/>
  </svg>
 </button>
 {#if showHistoryButton && hasHistory}
  <button class="view-history" type="button" aria-haspopup="dialog" onclick={()=>void showVersion(screenshots[0].version)}>View screenshot history</button>
 {/if}
{:else if selected || issueUrl}
<section class="screenshot-preview" aria-label="Feedback screenshot">
 {#if selected && failedSrc === src}
  <p role="status">Screenshot unavailable</p>
 {:else if selected}
  <div class="screenshot-frame" class:tall={isTallUnpinned&&!comparing} style:--split={split+'%'} style:width={width&&height?(isTallUnpinned&&!comparing?`min(${width}px, 100%)`:`min(${width}px, ${width/height*60}dvh, ${width/height*640}px)`):undefined}>
   <button type="button" class="image-trigger" disabled={comparing} aria-label="Open screenshot" aria-haspopup="dialog" onclick={() => void open()}>
    {#key src}<img bind:this={image} onload={measure} onerror={() => failedSrc = src} class="screenshot" {src} alt="Captured viewport"/>{/key}
   </button>
   {@render comparison()}
   {#if position}<PinRectangle {position} {color}/>
    <button use:peekPin bind:this={marker} type="button" class="screenshot-pin" aria-label="Feedback pin" title="Drag aside to peek underneath" style:left={position.x*100+'%'} style:top={position.y*100+'%'} style:--pin-color={color} onclick={locate}>{number}</button>
   {/if}
  </div>
 {/if}
 <div class="screenshot-tools" class:multiple={hasHistory}>
  {#if hasHistory}
   {@render history()}
  {:else if position}
   {@render pinTools()}
  {:else if selected}
   <strong>Screenshot</strong>
  {/if}
  {#if comparing}
   <button type="button" class="secondary push" aria-haspopup="dialog" onclick={() => void open()}>Expand</button>
  {:else if issueUrl}
   <button type="button" class="secondary capture" class:push={!!selected} aria-haspopup="dialog" onclick={()=>capture.launch()}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
     <rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.5"/><path d="m21 15-5-5L5 21"/>
    </svg>
    {selected?'Update screenshot':'Add screenshot'}
   </button>
  {/if}
 </div>
 {#if selected && (hasHistory || selected.screenshotSource)}
  <div class="screenshot-tools caption">
   {#if comparing && before}
    <small>{formatDate(before.createdAt)} → {formatDate(selected.createdAt)}</small>
   {:else}
    {@const source = sourceLabel(selected,originalSource)}
    <small aria-live="polite">{source ? source+' · ' : ''}{person(selected.authorId)} · <time datetime={selected.createdAt}>{formatDate(selected.createdAt)}</time></small>
    {#if position && hasHistory}{@render pinTools()}{/if}
   {/if}
  </div>
 {/if}
</section>
{/if}
{#if issueUrl}
 <ScreenshotCapture bind:this={capture} {reportId} {projectId} {issueUrl} {widgetEnabled}
  version={screenshots[0]?.version??0}
  onSaved={()=>{version=null;comparing=false;}} />
{:else if fileViewerHref}
 <small>To {selected ? 'update' : 'add'} a screenshot, <a href={fileViewerHref}>open the file viewer</a>.</small>
{/if}
{#if selected}
<InstanceId>
{#snippet children(headingId)}
<dialog bind:this={dialog} class="screenshot-dialog" aria-labelledby={headingId} use:dismissBackdrop={close} onclose={() => dialogOpen = false}>
 {#if dialogOpen}
 <div class="modal-layout">
  <header><h2 id={headingId}>{sourceLabel(selected,originalSource)||'Screenshot'}</h2>
  <div class="screenshot-tools modal-tools">
   {#if hasHistory}{@render history()}{/if}
   {#if position}{@render pinTools()}{/if}
   <button type="button" class="secondary" aria-pressed={fullSize} onclick={()=>fullSize=!fullSize}>{fullSize?'Fit to window':'Full size'}</button>
  </div>
   <button type="button" class="modal-close secondary" aria-label="Close screenshot" onclick={close}><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
  </header>
  <div class="modal-stage" bind:clientWidth={stageWidth} bind:clientHeight={stageHeight}>
   {#if failedSrc === src}
    <p role="status">Screenshot unavailable</p>
   {:else}
   <div class="screenshot-frame modal-frame" style:--split={split+'%'} style:width={expandedWidth>0?expandedWidth+'px':undefined}>
    {#key src}<img class="screenshot" {src} alt="Expanded feedback screenshot" onload={measure} onerror={() => failedSrc = src}/>{/key}
    {@render comparison()}
    {#if position}<PinRectangle {position} {color}/><button use:peekPin bind:this={modalMarker} type="button" class="screenshot-pin" aria-label="Feedback pin" title="Drag aside to peek underneath" style:left={position.x*100+'%'} style:top={position.y*100+'%'} style:--pin-color={color} onclick={locate}>{number}</button>{/if}
   </div>
   {/if}
  </div>
 </div>
 {/if}
</dialog>
{/snippet}
</InstanceId>
{/if}

<style>
 .current-shot { display:flex; align-items:center; gap:11px; text-align:left; width:100%; padding:0; background:transparent; color:var(--fn-ink); font-size:13px; font-weight:550; }
 .current-shot img { width:44px; height:54px; border-radius:4px; object-fit:contain; background:var(--fn-canvas); box-shadow:0 0 0 1px var(--fn-border); }
 .current-shot small { display:block; margin-top:3px; color:var(--fn-muted); font-size:12px; font-weight:400; }
 .current-shot svg { margin-left:auto; color:var(--fn-muted); }
 .current-shot:hover { color:var(--fn-accent-ink); }
 .view-history { width:100%; font-size:13px; margin-top:12px; }
 .screenshot-preview {display:flex;flex-direction:column;gap:12px;container-type:inline-size}
 .screenshot-tools {display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 .history {display:flex;align-items:center;gap:4px;max-width:100%;flex-shrink:0}
 .history .secondary {display:grid;place-items:center;padding:7px;flex:none}
 .history .secondary:disabled {cursor:default;opacity:.4}
 .history :global(button.fn-select) {width:160px;padding:6px 9px;gap:5px}
 .history :global(.fn-select-label) {font-size:13px}
 .pair {display:flex;gap:12px;align-items:center}
 .pair :global(button.fn-select) {padding:6px 8px;width:auto;font-size:13px}
 .image-trigger:disabled {opacity:1;cursor:default}
 .caption {min-height:34px}
 .caption small {margin-right:auto}
 .capture {display:inline-flex;gap:7px;align-items:center}
 .push {margin-left:auto}
 .secondary:hover:not(:disabled) {background:var(--fn-soft)}
 @container (max-width:430px) {
  .multiple {gap:6px}
  .multiple .history :global(button.fn-select) {flex:1}
  .multiple .capture {margin-left:0}
  .caption {min-height:0}
 }
 @media (max-width:760px) {
  .screenshot-dialog .modal-tools {flex-wrap:wrap}
 }
 .secondary{background:var(--fn-surface);color:var(--fn-body);border:1px solid var(--fn-border);padding:7px 10px;font-size:12px}.screenshot-tools label{display:flex;align-items:center;gap:8px;font-size:12px;margin:0;white-space:nowrap;flex-shrink:0}.screenshot-tools select{width:auto;padding:6px 9px;font-size:12px}.screenshot-frame{position:relative;max-width:100%;line-height:0;border-radius:var(--fn-radius);box-shadow:0 0 0 1px var(--fn-border)}.screenshot-frame.tall{max-height:min(60dvh,640px);overflow-y:auto;overscroll-behavior:contain}.screenshot-frame.tall .image-trigger:focus-visible{outline-offset:-3px}.image-trigger{display:block;width:100%;padding:0;margin:0;border:0;background:transparent;border-radius:var(--fn-radius);cursor:zoom-in}.image-trigger:focus-visible{outline:3px solid var(--fn-focus);outline-offset:3px}.screenshot{display:block;width:100%;height:auto;border-radius:var(--fn-radius)}.screenshot-pin{position:absolute;transform:translate(-50%,-50%);display:grid;place-items:center;width:28px;height:28px;padding:0;margin:0;border:2px solid white;border-radius:50%;background:var(--pin-color);color:white;font:700 12px/1 system-ui;box-shadow:0 1px 6px #0006;isolation:isolate;z-index:1}.screenshot-pin::before{content:'';position:absolute;inset:-2px;border:2px solid var(--pin-color);border-radius:50%;animation:pin-pulse 1.2s ease-out 3 forwards;pointer-events:none}.screenshot-pin:focus-visible{outline:3px solid var(--pin-color);outline-offset:4px}
 .screenshot-dialog{width:min(96vw,1600px);height:92dvh;max-width:96vw;max-height:92dvh;padding:0;border:1px solid var(--fn-border);border-radius:var(--fn-radius);background:var(--fn-surface);color:var(--fn-ink);box-shadow:0 20px 80px #0005;overflow:hidden}.screenshot-dialog::backdrop{background:#0009;backdrop-filter:blur(3px)}.modal-layout{display:flex;flex-direction:column;height:100%;min-height:0}.screenshot-dialog header{display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:12px;padding:8px 12px;margin:0;flex-shrink:0;border-bottom:1px solid var(--fn-border)}.screenshot-dialog header h2{font-size:14px;margin:0;padding:0;white-space:nowrap}.modal-close{display:grid;place-items:center;width:32px;height:32px;padding:6px;flex-shrink:0}.modal-close svg{width:20px;height:20px}.modal-tools{padding:0;margin:0 0 0 auto;flex-wrap:nowrap;min-width:0;overflow-x:auto}.modal-tools button{white-space:nowrap;flex-shrink:0}.modal-tools :global(.fn-select){min-height:32px;padding-top:5px;padding-bottom:5px}.modal-stage{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:24px;background:var(--fn-canvas)}.modal-frame{max-width:none;margin:0 auto}.modal-frame .screenshot{border-radius:var(--fn-radius)}
 @media(max-width:600px){.screenshot-dialog header{gap:6px;padding:6px 8px}.screenshot-dialog header h2,.color-label{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}.modal-tools{margin-left:0;flex:1;gap:6px}}
 @keyframes pin-pulse{from{transform:scale(1);opacity:.9}to{transform:scale(2.4);opacity:0}}
 @media(prefers-reduced-motion:reduce){.screenshot-pin::before{animation:none;inset:-6px}}
</style>
