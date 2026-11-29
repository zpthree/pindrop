<script lang="ts">
 import ThemeToggle from './ThemeToggle.svelte';
 import {onMount} from 'svelte';
 let theme='system';
 function apply(){document.documentElement.dataset.theme=theme;try{localStorage.setItem('fieldnotes-theme',theme);}catch{}}
 onMount(()=>{
  theme=document.documentElement.dataset.theme||'system';
  const sync=(event:StorageEvent)=>{if(event.key==='fieldnotes-theme'){theme=['light','dark'].includes(event.newValue||'')?event.newValue!:'system';document.documentElement.dataset.theme=theme;}};
  window.addEventListener('storage',sync);return ()=>window.removeEventListener('storage',sync);
 });
</script>
<ThemeToggle value={theme} onChange={(value)=>{theme=value;apply();}}/>
