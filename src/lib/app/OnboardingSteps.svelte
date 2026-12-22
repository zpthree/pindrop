<script lang="ts">
 export let current: 1 | 2 | 3;
 export let align: 'center' | 'start' = 'center';

 const steps = ['Verify email', 'Name your team', 'Choose a plan'] as const;
</script>

<ol class="onboarding-steps" class:start={align === 'start'} aria-label="Setup steps">
 {#each steps as label, index}
  {@const step = index + 1}
  {@const done = step < current}
  {@const active = step === current}
  <li class:done class:active aria-current={active ? 'step' : undefined}>
   <span class="step-num" aria-hidden="true">
    {#if done}
     <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
      <path d="m3.5 8.5 3 3 6-6.5" />
     </svg>
    {:else}
     {step}
    {/if}
   </span>
   <span>{label}</span>
  </li>
 {/each}
</ol>

<style>
 .onboarding-steps {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px 18px;
  list-style: none;
  margin: 0 0 22px;
  padding: 0;
  font-size: 13px;
  line-height: 1.3;
  color: var(--subtle, var(--fn-muted));
 }
 .onboarding-steps.start {
  justify-content: flex-start;
 }
 li {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
 }
 .step-num {
  display: inline-grid;
  place-items: center;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  border: 1px solid var(--rule, var(--fn-border));
  background: var(--fn-surface);
  color: var(--subtle, var(--fn-muted));
  font-size: 11px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
 }
 .step-num svg {
  width: 12px;
  height: 12px;
 }
 li.active {
  color: var(--text, var(--fn-ink));
  font-weight: 600;
 }
 li.active .step-num {
  border-color: var(--fn-accent);
  background: var(--fn-accent);
  color: var(--fn-accent-contrast);
 }
 li.done {
  color: var(--text, var(--fn-ink));
 }
 li.done .step-num {
  border-color: var(--fn-success-ink);
  background: var(--fn-success-bg);
  color: var(--fn-success-ink);
 }
</style>
