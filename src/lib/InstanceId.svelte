<script lang="ts">
 import type { Snippet } from 'svelte';

 // Supply a hydration-stable ID to components using legacy Svelte syntax.
 const id = $props.id();
 let { children }: { children: Snippet<[string]> } = $props();
</script>

{@render children(id)}
