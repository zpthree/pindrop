<script lang="ts">
 import { searchSelect } from '#lib/search-select.ts';
 import type { Project } from './feedback';

 let {
  projects, label, value = $bindable(), placeholder, required = false, disabled = false,
  showId = false, hideLabel = false, onchange
 }: {
  projects: Project[];
  label: string;
  value: string;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  showId?: boolean;
  hideLabel?: boolean;
  onchange?: (value: string) => void;
 } = $props();
</script>

{#snippet control()}
 <select use:searchSelect={value} bind:value {required} {disabled} aria-label={label} onchange={(e) => onchange?.(e.currentTarget.value)}>
  {#if placeholder}<option value="">{placeholder}</option>{/if}
  {#each projects as project (project._id)}
   <option value={project._id}>{project.name}{showId ? ' (' + project._id + ')' : ''}</option>
  {/each}
 </select>
{/snippet}

{#if hideLabel}
 {@render control()}
{:else}
 <label><span>{label}</span>{@render control()}</label>
{/if}
