<script lang="ts">
 export let label: string;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard users need to scroll wide tables.) -->
<div class="panel table-region" role="region" aria-label={label} tabindex="0">
 <slot />
</div>

<style>
 .table-region {width:100%;min-width:0;overflow-x:auto}
 .table-region:focus-visible {outline:2px solid var(--fn-focus);outline-offset:2px}
</style>
