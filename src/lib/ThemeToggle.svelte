<script lang="ts">
 export let value='system';
 export let disabled=false;
 export let onChange:(value:string)=>void;
 const options=[
  {value:'system',label:'System theme',path:'M9 17.25v3m6-3v3M7.5 20.25h9M3.75 3.75h16.5a1.5 1.5 0 0 1 1.5 1.5v10.5a1.5 1.5 0 0 1-1.5 1.5H3.75a1.5 1.5 0 0 1-1.5-1.5V5.25a1.5 1.5 0 0 1 1.5-1.5Z'},
  {value:'light',label:'Light theme',path:'M12 3v1.5m0 15V21m9-9h-1.5m-15 0H3m15.364-6.364-1.06 1.06M6.696 17.304l-1.06 1.06m12.728 0-1.06-1.06M6.696 6.696l-1.06-1.06M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z'},
  {value:'dark',label:'Dark theme',path:'M21.752 15.002A9.718 9.718 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 2.25 12c0 5.385 4.365 9.75 9.75 9.75a9.753 9.753 0 0 0 9.752-6.748Z'}
 ];
</script>
<div class="theme-toggle" role="group" aria-label="Appearance">
 {#each options as option}
  <button type="button" {disabled} aria-label={option.label} title={option.label} aria-pressed={value===option.value} onclick={()=>onChange(option.value)}>
   <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d={option.path}/></svg>
  </button>
 {/each}
</div>
<style>
 .theme-toggle{display:inline-flex;align-items:center;gap:4px;padding:4px;border:1px solid var(--fn-border);border-radius:12px;background:var(--fn-canvas)}
 .theme-toggle button{display:grid;place-items:center;flex:none;width:40px;height:36px;margin:0;padding:8px;border:0;border-radius:8px;background:transparent;color:var(--fn-muted);cursor:pointer;box-shadow:none}
 .theme-toggle button:hover{background:var(--fn-soft);color:var(--fn-accent-ink)}
 .theme-toggle button[aria-pressed=true]{background:var(--fn-accent);color:var(--fn-accent-contrast,white)}
 .theme-toggle button:focus-visible{outline:2px solid var(--fn-focus);outline-offset:2px}
 .theme-toggle button:disabled{opacity:.5;cursor:wait}
 svg{display:block;width:20px;height:20px;pointer-events:none}
</style>
