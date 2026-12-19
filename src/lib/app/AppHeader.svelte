<script lang="ts">
 import BrandMark from '#lib/BrandMark.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';

 export let branding = DEFAULT_BRANDING;
 export let onboarding = false;
 export let view = '';
 export let isFeedbackList = false;
 export let isProofsList = false;
 export let feedbackTotal = 0;
 export let proofsTotal = 0;
</script>

<header class="app-topbar dashed-divider">
 <div class="bar-inner">
  <div class="topbar-brand">
   <a href={onboarding ? '/organizations' : '/inbox'} class="brand-link" aria-label={branding.appName + ' home'}>
    <BrandMark {branding} size="sm" />
   </a>
  </div>

  {#if !onboarding}
   <nav class="primary-nav" aria-label="Primary navigation">
    <a href="/inbox" class:active={view === 'feedback'} aria-current={isFeedbackList ? 'page' : undefined}>
     <span>All feedback</span>
     <b class="nav-count">{feedbackTotal}</b>
    </a>
    <a href="/proofs" class:active={view === 'proofs'} aria-current={isProofsList ? 'page' : undefined}>
     <span>Proofs</span>
     {#if proofsTotal > 0}<b class="nav-count">{proofsTotal}</b>{/if}
    </a>
    <a href="/folders" class:active={view === 'folders'} aria-current={view === 'folders' ? 'page' : undefined}>
     <span>Files</span>
    </a>
    <a href="/projects" class:active={view === 'projects'} aria-current={view === 'projects' ? 'page' : undefined}>
     <span>Projects</span>
    </a>
   </nav>
  {/if}

  <div class="topbar-actions"><slot name="actions" /></div>

  <div class="topbar-end"><slot /></div>
 </div>
</header>

<style>
 .app-topbar {
  position: sticky;
  top: 0;
  z-index: 5;
  flex: none;
  padding-block: 10px;
  background: var(--fn-surface);
 }
 .bar-inner {
  min-height: 40px;
  gap: 24px;
 }
 .topbar-brand {display:flex;align-items:center;gap:10px;min-width:0;flex-shrink:0}
 .brand-link {
  display:inline-flex;
  align-items:center;
  text-decoration:none;
  color:var(--fn-ink);
  border-radius:6px;
  font-size:18px;
  font-weight:800;
  letter-spacing:-.5px;
  line-height:1.15;
 }
 .primary-nav {display:flex;align-items:center;gap:4px;flex:1;min-width:0}
 .primary-nav a {
  display:inline-flex;
  align-items:center;
  gap:8px;
  padding:8px 13px;
  border-radius:8px;
  font-size:14px;
  font-weight:600;
  color:var(--fn-muted);
  text-decoration:none;
  white-space:nowrap;
  transition:background-color .15s ease,color .15s ease;
 }
 .primary-nav a:hover {background:var(--fn-soft);color:var(--fn-ink)}
 .primary-nav a.active {background:var(--fn-soft);color:var(--fn-ink)}
 @supports (color: contrast-color(red)) {
  .primary-nav a.active {color:contrast-color(var(--fn-soft))}
 }
 .nav-count {font-size:11px;font-weight:700;line-height:1;padding:3px 7px;border-radius:999px;background:var(--fn-surface);border:1px solid var(--fn-border);color:var(--fn-ink)}
 .topbar-actions:empty {display:none}
 .topbar-actions {display:flex;align-items:center;gap:8px;flex-shrink:0}
 .topbar-actions :global(button) {display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 12px;font-size:13px;white-space:nowrap}
 .topbar-end {display:flex;align-items:center;gap:10px;margin-left:auto;flex-shrink:0}
 @media(max-width:1000px) {
  .bar-inner {gap:14px}
 }
 @media(max-width:900px) {
  .bar-inner {flex-wrap:wrap;row-gap:8px;column-gap:12px}
  .topbar-brand {order:1;margin-right:auto}
  .topbar-actions {order:2}
  .topbar-end {order:3;margin-left:0}
  .primary-nav {order:4;flex-basis:100%;overflow-x:auto;padding-bottom:2px}
 }
 @media(max-width:700px) {
  .topbar-end {order:2}
  .primary-nav {order:3}
  .primary-nav a {padding:7px 10px;font-size:13px}
  .topbar-actions {order:4;flex-basis:100%;flex-wrap:wrap}
  .topbar-actions :global(button) {height:32px;padding:0 10px;font-size:12px}
 }
</style>
