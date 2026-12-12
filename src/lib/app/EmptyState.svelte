<script lang="ts">
 import BrandGlyph from '#lib/BrandGlyph.svelte';

 export let title: string;
 export let body: string;
 export let showGlyph: boolean;
</script>

<div class="panel empty">
 {#if showGlyph}<BrandGlyph size="36px" />{/if}
 <h2>{title}</h2>
 <p>{body}</p>
 <div class="actions"><slot /></div>
</div>

<style>
 .empty {text-align:center;padding:70px 20px}
 .actions {display:flex;align-items:center;justify-content:center;gap:10px;flex-wrap:wrap}
</style>
