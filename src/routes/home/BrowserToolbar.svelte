<script lang="ts">
 import BrandGlyph from '#lib/BrandGlyph.svelte';

 let { url, extension = false }: { url: string; extension?: boolean } = $props();
</script>

<div class="browser-bar" aria-hidden="true">
 <div class="dots"><i></i><i></i><i></i></div>
 <span class="address">
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round">
   <path d="M5 10h14v11H5ZM8 10V7a4 4 0 0 1 8 0v3"/>
  </svg>
  {url}
 </span>
 {#if extension}<div class="extension"><BrandGlyph size="4.1cqw" /></div>{/if}
</div>

<style>
 .browser-bar {
  display:grid;
  grid-template-columns:1fr 60% 1fr;
  align-items:center;
  height:clamp(30px,8.2cqw,54px);
  color-scheme:light;
  background:#fff;
 }
 .dots {display:flex;gap:.95cqw;margin-left:3.34cqw}
 .dots i {width:1.6cqw;aspect-ratio:1;border-radius:50%;background:var(--fn-scroll)}
 .address {
  display:flex;
  align-items:center;
  justify-content:center;
  gap:.48em;
  padding:.42em 0;
  background:var(--fn-soft);
  color:var(--subtle);
  border-radius:.56em;
  font-size:max(10px,2.06cqw);
  line-height:1.2;
  letter-spacing:.012em;
 }
 .address svg {width:.95em;height:.95em}
 .extension {display:flex;justify-self:end;margin-right:3.34cqw}
</style>
