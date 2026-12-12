<script lang="ts">
 import type {PinPosition} from './pin-selection';
 export let position:PinPosition;
 export let color='var(--fn-accent)';
</script>
{#if position.width && position.height}
 <span aria-hidden="true" class="pin-selection" style:border-color={color}
  style:left={position.x*100+'%'} style:top={position.y*100+'%'}
  style:width={position.width*100+'%'} style:height={position.height*100+'%'}></span>
{/if}
<style>
 .pin-selection{position:absolute;pointer-events:none;box-sizing:border-box;border:2px solid}
</style>
