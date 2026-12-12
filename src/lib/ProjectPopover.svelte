<script lang="ts">
 import {onMount} from 'svelte';
 export let id:string;
 export let label:string;
 export let text:string;
 let trigger:HTMLButtonElement,panel:HTMLDivElement,expanded=false;
 function position(){
  if(!panel?.matches(':popover-open'))return;
  const anchor=trigger.getBoundingClientRect(),gap=8,margin=12;
  panel.style.maxHeight=Math.max(120,window.innerHeight-margin*2)+'px';
  const width=panel.offsetWidth,height=panel.offsetHeight;
  panel.style.left=Math.max(margin,Math.min(anchor.right-width,window.innerWidth-width-margin))+'px';
  const top=anchor.bottom+gap+height<=window.innerHeight-margin?anchor.bottom+gap:anchor.top-gap-height;
  panel.style.top=Math.max(margin,Math.min(top,window.innerHeight-height-margin))+'px';
 }
 onMount(()=>{
  const resize=new ResizeObserver(position);resize.observe(panel);
  window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
  return ()=>{resize.disconnect();window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);};
 });
</script>

<button bind:this={trigger} type="button" class="secondary popover-trigger" popovertarget={id} aria-label={label} aria-haspopup="dialog" aria-expanded={expanded} title={label}>
 {text}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
</button>
<div bind:this={panel} {id} popover="auto" class="project-popover" role="dialog" aria-label={label} tabindex="-1" ontoggle={()=>{expanded=panel.matches(':popover-open');if(expanded)position();}}>
 <h3>{label}</h3>
 <slot/>
</div>

<style>
 .popover-trigger{display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap}
 .project-popover{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:360px;max-width:calc(100vw - 24px);padding:20px;overflow:auto;border:1px solid var(--fn-border);border-radius:var(--fn-radius);background:var(--fn-surface);color:var(--fn-ink);box-shadow:0 12px 36px #0002;font:14px/1.5 system-ui}
 .project-popover h3{margin:0 0 16px;font-size:16px}
</style>
