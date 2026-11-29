<script lang="ts">
 import { onMount } from 'svelte';

 type ThemeChoice = 'system' | 'dark' | 'light';
 let theme: ThemeChoice = 'system';

 const themeOptions: { value: ThemeChoice; label: string }[] = [
  { value: 'system', label: 'Auto' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
 ];

 function setTheme(next: ThemeChoice) {
  theme = next;
  document.documentElement.dataset.theme = next;
  try {
   localStorage.setItem('fieldnotes-theme', next);
  } catch {}
 }

 onMount(() => {
  const current = document.documentElement.dataset.theme;
  theme = current === 'light' || current === 'dark' ? current : 'system';
  const sync = (event: StorageEvent) => {
   if (event.key === 'fieldnotes-theme') {
    theme = event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'system';
    document.documentElement.dataset.theme = theme;
   }
  };
  window.addEventListener('storage', sync);
  return () => window.removeEventListener('storage', sync);
 });
</script>

<section id="appearance" class="settings-section" aria-labelledby="appearance-heading">
 <h1 id="appearance-heading">Appearance</h1>
 <p class="section-lead">Choose light, dark, or follow your system’s appearance.</p>

 <div class="theme-grid" role="radiogroup" aria-label="Theme">
  {#each themeOptions as option}
   <button
    type="button"
    role="radio"
    class="theme-card"
    class:selected={theme === option.value}
    aria-checked={theme === option.value}
    onclick={() => setTheme(option.value)}
   >
    <span class="theme-preview theme-preview-{option.value}" aria-hidden="true">
     {#if option.value === 'system'}
      <span class="split-half split-dark">
       <span class="win-dots"><i></i><i></i></span>
       <span class="win-bar"></span>
       <span class="win-lines"><i></i><i></i><i></i></span>
      </span>
      <span class="split-half split-light">
       <span class="win-dots right"><i></i><i></i></span>
       <span class="win-rows"><i></i><i></i><i></i></span>
      </span>
     {:else}
      <span class="win-top">
       <span class="win-dots"><i></i><i></i><i></i></span>
       <span class="win-dots right"><i></i><i></i></span>
      </span>
      <span class="win-body">
       <span class="win-bar"></span>
       <span class="win-lines"><i></i><i></i><i></i><i></i></span>
      </span>
     {/if}
    </span>
    <span class="theme-card-label">{option.label}</span>
   </button>
  {/each}
 </div>

 <small class="field-hint">Your preference is saved in this browser. Auto follows your system theme.</small>
</section>

<style>
 .theme-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 190px));
  gap: 16px;
  margin-bottom: 16px;
 }

 .theme-card {
  display: flex;
  flex-direction: column;
  padding: 0;
  border-radius: 10px;
  border: 1px solid var(--fn-border);
  background: var(--fn-surface);
  color: var(--fn-ink);
  overflow: hidden;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
 }

 .theme-card:hover {
  filter: none;
  border-color: var(--fn-muted);
 }

 .theme-card.selected {
  border-color: var(--fn-accent);
  box-shadow: 0 0 0 1px var(--fn-accent);
 }

 .theme-card:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }

 .theme-preview {
  display: flex;
  flex-direction: column;
  height: 92px;
  width: 100%;
  border-bottom: 1px solid var(--fn-border);
  position: relative;
 }

 .theme-preview-system {
  flex-direction: row;
 }

 .theme-preview-dark {
  background: #141518;
  color: #e4e4e7;
 }

 .theme-preview-light {
  background: #ffffff;
  color: #27272a;
 }

 .split-half {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 8px;
  gap: 8px;
 }

 .split-dark {
  background: #141518;
 }

 .split-light {
  background: #ffffff;
  border-left: 1px solid #e4e4e7;
 }

 .win-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 10px 6px;
 }

 .win-dots {
  display: inline-flex;
  gap: 4px;
 }

 .win-dots.right {
  margin-left: auto;
 }

 .win-dots i {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #71717a;
  opacity: 0.65;
 }

 .win-dots.right i:first-child {
  background: #22c55e;
  opacity: 0.9;
 }

 .win-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 4px 12px 10px;
 }

 .win-bar {
  display: block;
  width: 44px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  opacity: 0.75;
 }

 .split-dark .win-bar {
  background: #f4f4f5;
 }

 .win-lines,
 .win-rows {
  display: flex;
  flex-direction: column;
  gap: 5px;
 }

 .win-lines i,
 .win-rows i {
  display: block;
  height: 4px;
  border-radius: 999px;
  background: #71717a;
  opacity: 0.35;
 }

 .win-lines i:nth-child(1) { width: 72%; }
 .win-lines i:nth-child(2) { width: 58%; }
 .win-lines i:nth-child(3) { width: 66%; }
 .win-lines i:nth-child(4) { width: 48%; }

 .win-rows {
  margin-top: 14px;
 }

 .win-rows i {
  width: 85%;
  height: 6px;
  background: #e4e4e7;
  opacity: 1;
 }

 .theme-card-label {
  display: block;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 500;
  color: var(--fn-ink);
 }

 @media (max-width: 640px) {
  .theme-grid {
   grid-template-columns: repeat(3, minmax(0, 1fr));
   gap: 10px;
  }
 }
</style>
