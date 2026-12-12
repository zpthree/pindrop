<script lang="ts">
 import { searchSelect } from '#lib/search-select.ts';
 import { reviewGuideDays } from '#lib/review-duration.ts';

 export let label: string;
 export let hours: number;
 export let disabled = false;
 export let onchange: (() => void) | undefined = undefined;
</script>

<label>
 <span>{label}</span>
 <select bind:value={hours} use:searchSelect={hours} {disabled} {onchange}>
  {#each reviewGuideDays as days}
   <option value={days * 24} selected={hours === days * 24}>{days} {days === 1 ? 'day' : 'days'}</option>
  {/each}
 </select>
</label>
