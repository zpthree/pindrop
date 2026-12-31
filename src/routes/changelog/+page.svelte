<script lang="ts">
 import '@fontsource-variable/rubik';
 import '#lib/marketing.css';
 import BrandMark from '#lib/BrandMark.svelte';
 import SiteFooter from '#lib/SiteFooter.svelte';
 import ThemeSwitcher from '#lib/ThemeSwitcher.svelte';
 import { DEFAULT_BRANDING } from '#lib/branding.ts';
 import { resolveChangelogBack, resolveChangelogHome } from '#lib/changelog.ts';
 import type { PageData } from './$types';

 export let data: PageData;
 $: branding = data.branding ?? DEFAULT_BRANDING;
 $: changelog = data.changelog;
 $: refContext = { workspaceHref: data.workspaceHref, siteOrigin: data.siteOrigin ?? null };
 $: backLink = resolveChangelogBack(data.ref, refContext);
 $: homeHref = resolveChangelogHome(data.ref, refContext);

 function hasDistinctTitle(release: PageData['changelog']['releases'][number]) {
  if (release.unreleased) return false;
  if (release.version && release.title === release.version) return false;
  if (release.date && (release.title === release.date || release.title === release.formattedDate)) return false;
  if (!release.version && !release.date) return false;
  return Boolean(release.title);
 }
</script>

<svelte:head>
 <title>{changelog.title} · {branding.appName}</title>
 <meta name="referrer" content="no-referrer" />
</svelte:head>

<div class="marketing changelog-page">
 <header class="marketing-bar dashed-divider">
  <div class="bar-inner">
   <a class="wordmark" href={homeHref} rel={backLink.external && homeHref === data.siteOrigin ? 'noreferrer' : undefined}><BrandMark {branding} /></a>
   <nav aria-label="Main">
    <a class="marketing-button outline" href={backLink.href} rel={backLink.external ? 'noreferrer' : undefined}>
     {#if backLink.isBack}
      <svg class="back-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
       <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18" />
      </svg>
     {/if}
     {backLink.label}
    </a>
   </nav>
  </div>
 </header>

 <main>
  <header class="hero">
   <h1><span class="highlight">{changelog.title}</span></h1>
   {#if changelog.introHtml}
    <div class="intro">{@html changelog.introHtml}</div>
   {/if}
  </header>

  {#if changelog.releases.length}
   <div class="releases">
    {#each changelog.releases as release, i (release.id)}
     {@const titled = hasDistinctTitle(release)}
     {#if i > 0 && (!release.date || release.date !== changelog.releases[i - 1].date)}
      <hr />
     {/if}
     <article class="release" id={release.id}>
      <div class="release-meta">
       {#if titled}
        <a class="release-anchor" href={'#' + release.id}>
         {#if release.version}
          <span class="version-pill">{release.version}</span>
         {/if}
         {#if release.date}
          <time datetime={release.date}>{release.formattedDate ?? release.date}</time>
         {/if}
        </a>
       {:else}
        <h2 class="release-meta-heading">
         <a class="release-anchor" href={'#' + release.id}>
          {#if release.unreleased}
           <span class="version-pill unreleased">Unreleased</span>
          {:else if release.version}
           <span class="version-pill">{release.version}</span>
           {#if release.date}
            <time datetime={release.date}>{release.formattedDate ?? release.date}</time>
           {/if}
          {:else if release.date}
           <time datetime={release.date}>{release.formattedDate ?? release.date}</time>
          {:else}
           <span>{release.title}</span>
          {/if}
         </a>
        </h2>
       {/if}
      </div>

      <div>
       {#if titled}
        <h2 class="release-title">
         <a href={'#' + release.id}>{release.title}</a>
        </h2>
       {/if}

       {#if release.summaryHtml}
        <div class="prose" class:with-sections={release.sections.length > 0}>
         {@html release.summaryHtml}
        </div>
       {/if}

       {#if release.sections.length}
        <div class="sections">
         {#each release.sections as section}
          <section class="change-group">
           {#if section.category === 'other'}
            <h3 class="section-heading">{section.title}</h3>
           {:else}
            <h3 class="category-badge {section.category}">{section.title}</h3>
           {/if}
           <div class="prose">{@html section.bodyHtml}</div>
          </section>
         {/each}
        </div>
       {/if}
      </div>
     </article>
    {/each}
   </div>
  {:else}
   <p class="empty">No changelog entries yet.</p>
  {/if}
 </main>

 <SiteFooter>
  <div class="appearance"><ThemeSwitcher /></div>
 </SiteFooter>
</div>

<style>
 .changelog-page {
  min-height: 100svh;
  display: flex;
  flex-direction: column;
 }
 .wordmark {
  font-size: 23px;
  font-weight: 800;
  letter-spacing: -.8px;
 }
 header nav {
  display: flex;
  align-items: center;
  gap: 16px;
  font-size: 14px;
 }
 .back-icon {
  width: 15px;
  height: 15px;
  flex: none;
 }
 main {
  max-width: 920px;
  padding-block: clamp(36px, 6vw, 72px) clamp(56px, 8vw, 96px);
  flex: 1;
  overflow-wrap: anywhere;
 }
 .hero {
  max-width: 640px;
  margin-bottom: clamp(32px, 5vw, 56px);
 }
 h1 {
  font: 700 clamp(34px, 7vw, 54px)/1.06 var(--heading);
  letter-spacing: -.05em;
  margin: 0;
 }
 .intro {
  margin-top: 14px;
  color: var(--subtle);
  font-size: 16px;
 }
 .intro :global(p) {
  margin: 0 0 8px;
 }
 .intro :global(p:last-child) {
  margin-bottom: 0;
 }
 .intro :global(a),
 .prose :global(a) {
  color: var(--fn-link);
  text-decoration: underline;
  text-underline-offset: 3px;
 }
 .releases {
  display: flex;
  flex-direction: column;
  gap: 28px;
 }
 .releases > hr {
  margin: 0;
 }
 .release {
  display: grid;
  grid-template-columns: 185px minmax(0, 1fr);
  gap: 24px;
  align-items: start;
  scroll-margin-top: 28px;
 }
 .release-meta {
  position: sticky;
  top: 24px;
  padding-top: 4px;
 }
 .release-meta-heading {
  margin: 0;
  font: 700 16px/1.35 var(--heading);
  letter-spacing: -.02em;
  color: var(--text);
 }
 .release-anchor {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  color: var(--subtle);
  text-decoration: none;
  font: 600 14px/1.4 ui-sans-serif, system-ui, sans-serif;
 }
 .release-anchor time {
  color: inherit;
 }
 .release-anchor:hover {
  color: var(--text);
  text-decoration: underline;
  text-underline-offset: 3px;
 }
 .release-anchor:focus-visible,
 .release-title a:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 3px;
  border-radius: 4px;
 }
 .version-pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--rule);
  background: var(--fn-soft);
  color: var(--text);
  font: 700 13px/1.3 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: .01em;
 }
 .version-pill.unreleased {
  background: var(--fn-warning-bg);
  color: var(--fn-warning-ink);
  border-color: transparent;
 }
 .release-title {
  margin: 0 0 12px;
  font: 700 clamp(20px, 2.5vw, 23px)/1.25 var(--heading);
  letter-spacing: -.03em;
  color: var(--text);
 }
 .release-title a {
  color: inherit;
  text-decoration: none;
 }
 .release-title a:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
 }
 .prose {
  width: 100%;
  font-size: 15px;
  line-height: 1.62;
  color: var(--text);
 }
 .prose.with-sections {
  margin-bottom: 20px;
 }
 .prose :global(p) {
  margin: 0 0 14px;
 }
 .prose :global(p:has(+ ul)),
 .prose :global(p:has(+ ol)) {
  color: var(--subtle);
 }
 .prose :global(p:last-child) {
  margin-bottom: 0;
 }
 .prose :global(ul),
 .prose :global(ol) {
  margin: 0;
  padding-left: 1.3em;
  display: flex;
  flex-direction: column;
  gap: 10px;
 }
 .prose :global(p + ul),
 .prose :global(p + ol) {
  margin-top: 2px;
 }
 .prose :global(ul + p),
 .prose :global(ol + p) {
  margin-top: 14px;
 }
 .prose :global(li::marker) {
  color: var(--fn-muted);
 }
 .prose :global(strong) {
  color: var(--text);
  font-weight: 650;
 }
 .prose :global(code) {
  font: .88em/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--fn-soft);
  border: 1px solid var(--rule);
 }
 .prose :global(pre) {
  margin: 12px 0;
  padding: 12px 14px;
  border-radius: 8px;
  overflow-x: auto;
  background: var(--fn-soft);
  border: 1px solid var(--rule);
 }
 .prose :global(pre code) {
  padding: 0;
  border: 0;
  background: transparent;
 }
 .sections {
  display: flex;
  flex-direction: column;
  gap: 20px;
 }
 .change-group {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
 }
 .section-heading {
  margin: 0;
  font: 700 16px/1.35 var(--heading);
  letter-spacing: -.015em;
  color: var(--text);
 }
 .category-badge {
  margin: 0;
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
  font: 700 12px/1.4 ui-sans-serif, system-ui, sans-serif;
  letter-spacing: .02em;
  background: var(--fn-soft);
  color: var(--text);
 }
 .category-badge.added {
  background: var(--fn-success-bg);
  color: var(--fn-success-ink);
 }
 .category-badge.changed {
  background: var(--fn-info-bg);
  color: var(--fn-info-ink);
 }
 .category-badge.fixed {
  background: var(--fn-soft);
  color: var(--fn-accent-ink);
 }
 .category-badge.deprecated {
  background: var(--fn-warning-bg);
  color: var(--fn-warning-ink);
 }
 .category-badge.removed,
 .category-badge.security {
  background: var(--fn-error-bg);
  color: var(--fn-error-ink);
 }
 .empty {
  color: var(--subtle);
 }
 .appearance {
  --fn-canvas: var(--page);
  --fn-border: var(--rule);
  --fn-muted: var(--subtle);
  --fn-accent: var(--text);
  --fn-accent-contrast: var(--page);
  display: flex;
 }
 @media (max-width: 760px) {
  .release {
   grid-template-columns: 1fr;
   gap: 8px;
  }
  .release-meta {
   position: static;
   padding-top: 0;
  }
  .release-anchor {
   flex-direction: row;
   align-items: center;
   gap: 10px;
  }
 }
</style>
