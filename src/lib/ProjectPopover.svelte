<script lang="ts">
 import {onMount} from 'svelte';
 export let id:string;
 export let label:string;
 export let text='';
 export let menu=false;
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
 function items(){return [...panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)')];}
 function keydown(event:KeyboardEvent){
  if(!menu||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
  event.preventDefault();const options=items(),index=options.indexOf(document.activeElement as HTMLElement);
  const next=event.key==='Home'?0:event.key==='End'?options.length-1:(index+(event.key==='ArrowDown'?1:-1)+options.length)%options.length;
  options[next]?.focus();
 }
 onMount(()=>{
  const resize=new ResizeObserver(position);resize.observe(panel);
  window.addEventListener('resize',position);window.addEventListener('scroll',position,true);
  return ()=>{resize.disconnect();window.removeEventListener('resize',position);window.removeEventListener('scroll',position,true);};
 });
</script>

<button bind:this={trigger} type="button" class="secondary popover-trigger" class:ellipsis={menu} popovertarget={id} aria-label={label} aria-haspopup={menu?'menu':'dialog'} aria-expanded={expanded} title={label} onkeydown={(event)=>{if(menu&&['ArrowDown','ArrowUp'].includes(event.key)){event.preventDefault();panel.showPopover();position();const options=items();(event.key==='ArrowUp'?options.at(-1):options[0])?.focus();}}}>
 {#if menu}<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>{:else}{text}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>{/if}
</button>
<div bind:this={panel} {id} popover="auto" class="project-popover" class:action-menu={menu} role={menu?'menu':'dialog'} aria-label={label} tabindex="-1" onkeydown={keydown} ontoggle={()=>{expanded=panel.matches(':popover-open');if(expanded){position();if(menu&&!panel.contains(document.activeElement))items()[0]?.focus();}}} onclick={(event)=>{if(menu&&(event.target as HTMLElement).closest('[role="menuitem"]')){panel.hidePopover();trigger.focus();}}}>
 {#if !menu}<h3>{label}</h3>{/if}
 <slot/>
</div>

<style>
 .popover-trigger{display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap}.popover-trigger.ellipsis{width:36px;height:36px;padding:7px}.project-popover{position:fixed;inset:auto;margin:0;box-sizing:border-box;width:360px;max-width:calc(100vw - 24px);padding:20px;overflow:auto;border:1px solid var(--fn-border);border-radius:var(--fn-radius);background:var(--fn-surface);color:var(--fn-ink);box-shadow:0 12px 36px #0002;font:14px/1.5 system-ui}.project-popover h3{margin:0 0 16px;font-size:16px}.project-popover.action-menu{width:210px;padding:6px}.action-menu :global([role="menuitem"]){display:block;width:100%;box-sizing:border-box;margin:0;padding:10px 12px;border:0;border-radius:var(--fn-radius);background:transparent;color:var(--fn-ink);font:14px/1.5 system-ui;text-align:left;text-decoration:none}.action-menu :global([role="menuitem"]:hover),.action-menu :global([role="menuitem"]:focus-visible){background:var(--fn-soft);color:var(--fn-accent-ink)}.action-menu :global([role="menuitem"]:focus-visible){outline:2px solid var(--fn-focus);outline-offset:-2px}.action-menu :global([role="menuitem"]:disabled){opacity:.5;cursor:default}
</style>
