<script lang="ts">
 import glyph from './pindrop.svg?raw';
 export let size = '1em';
</script>

<span style:width={size} style:height={size}>{@html glyph}</span>

<style>
 span { display: inline-flex; flex: none; vertical-align: middle }
 span :global(svg) { width: 100%; height: 100%; fill: var(--fn-accent) }
</style>
