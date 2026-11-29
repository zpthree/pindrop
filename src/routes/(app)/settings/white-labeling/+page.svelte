<script lang="ts">
 import { invalidate } from '$app/navigation';
 import BrandMark from '$lib/BrandMark.svelte';
 import {
  BRAND_COLOR_PRESETS,
  DEFAULT_BRANDING,
  deriveBrandPalette,
  normalizeHexColor
 } from '$lib/branding';
 import { api } from '$lib/app/api';

 export let data;
 $: user = data.user;
 $: branding = data.branding ?? DEFAULT_BRANDING;

 let brandBusy = false, brandError = '', brandSaved = '';
 let appName = (data.branding ?? DEFAULT_BRANDING).appName;
 let workspaceLabel = (data.branding ?? DEFAULT_BRANDING).workspaceLabel;
 let loginHeadline = (data.branding ?? DEFAULT_BRANDING).loginHeadline;
 let loginSubtitle = (data.branding ?? DEFAULT_BRANDING).loginSubtitle;
 let accentColor = (data.branding ?? DEFAULT_BRANDING).accentColor;
 let logoIncludesName = (data.branding ?? DEFAULT_BRANDING).logoIncludesName;
 let logoInput: HTMLInputElement | undefined;
 let faviconInput: HTMLInputElement | undefined;

 $: validColor = normalizeHexColor(accentColor) || DEFAULT_BRANDING.accentColor;
 $: previewPalette = deriveBrandPalette(validColor).light;
 $: previewBranding = {
  appName: appName.trim() || DEFAULT_BRANDING.appName,
  logoUrl: branding.logoUrl,
  logoIncludesName
 };

 function syncBrandingForm(source = branding) {
  appName = source.appName;
  workspaceLabel = source.workspaceLabel;
  loginHeadline = source.loginHeadline;
  loginSubtitle = source.loginSubtitle;
  accentColor = source.accentColor;
  logoIncludesName = source.logoIncludesName;
 }

 async function brandAct(fn: () => Promise<void>) {
  brandError = '';
  brandSaved = '';
  brandBusy = true;
  try { await fn(); } catch (e) { brandError = (e as Error).message; } finally { brandBusy = false; }
 }

 async function saveBranding() {
  await brandAct(async () => {
   const normalized = normalizeHexColor(accentColor);
   if (!normalized) throw new Error('Enter a valid 6-digit hex color such as #2563eb.');
   accentColor = normalized;
   const updated = await api('branding', 'PATCH', {
    appName,
    workspaceLabel,
    loginHeadline,
    loginSubtitle,
    accentColor: normalized,
    logoIncludesName
   });
   syncBrandingForm(updated);
   await invalidate('app:branding');
   brandSaved = 'Branding saved.';
  });
 }

 async function resetBranding() {
  await brandAct(async () => {
   const reset = await api('branding', 'DELETE', {});
   syncBrandingForm(reset);
   if (logoInput) logoInput.value = '';
   if (faviconInput) faviconInput.value = '';
   await invalidate('app:branding');
   brandSaved = 'Branding reset to defaults.';
  });
 }

 async function uploadAsset(kind: 'logo' | 'favicon', event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await brandAct(async () => {
   const limit = kind === 'favicon' ? 256 * 1024 : 1024 * 1024;
   if (file.size > limit) {
    throw new Error(kind === 'favicon' ? 'Favicon must be 256 KB or smaller.' : 'Logo must be 1 MB or smaller.');
   }
   const response = await fetch(`/api/branding/${kind}`, {
    method: 'POST',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
   });
   const result = await response.json();
   if (!response.ok) throw new Error(result.error || `Could not upload ${kind}.`);
   await invalidate('app:branding');
   brandSaved = kind === 'logo' ? 'Custom logo uploaded.' : 'Custom favicon uploaded.';
  });
  input.value = '';
 }

 async function removeAsset(kind: 'logo' | 'favicon') {
  await brandAct(async () => {
   const response = await fetch(`/api/branding/${kind}`, { method: 'DELETE' });
   const result = await response.json();
   if (!response.ok) throw new Error(result.error || `Could not remove ${kind}.`);
   await invalidate('app:branding');
   brandSaved = kind === 'logo' ? 'Custom logo removed.' : 'Custom favicon removed.';
  });
 }
</script>

<section id="branding" class="settings-section" aria-labelledby="branding-heading">
 <h1 id="branding-heading">White-labeling</h1>
 {#if user.role === 'admin'}
  <p class="section-lead">Customize the app name, color, logo, favicon, and sign-in screen for everyone in this workspace.</p>

  <div class="settings-form-wide">
   <div
    class="brand-preview"
    aria-label="Branding preview"
    style:--fn-accent={previewPalette['--fn-accent']}
    style:--fn-accent-ink={previewPalette['--fn-accent-ink']}
    style:--fn-accent-contrast={previewPalette['--fn-accent-contrast']}
    style:--fn-soft={previewPalette['--fn-soft']}
    style:--fn-border={previewPalette['--fn-border']}
   >
    <div class="brand-preview-left">
     <div class="brand-preview-mark"><BrandMark branding={previewBranding} /></div>
     {#if workspaceLabel.trim()}<span class="brand-preview-ws">{workspaceLabel.trim()}</span>{/if}
    </div>
    <div class="brand-preview-right">
     <span class="brand-preview-link">Sample link</span>
     <span class="brand-preview-pill">Primary button</span>
    </div>
   </div>

   {#if brandError}<p class="error" role="alert">{brandError}</p>{/if}
   {#if brandSaved}<p class="notice" role="status">{brandSaved}</p>{/if}

   <form class="settings-form" onsubmit={(event) => { event.preventDefault(); saveBranding(); }}>
    <label>
     <span>App name</span>
     <input bind:value={appName} maxlength="60" required placeholder="Field Notes" />
    </label>

    <label>
     <span>Workspace label</span>
     <input bind:value={workspaceLabel} maxlength="40" placeholder="Internal workspace" />
    </label>
    <small class="field-hint">Shown beside the brand in the navigation bar and on the sign-in screen. Leave blank to hide.</small>

    <div class="color-field">
     <label for="brand-color-hex">App color</label>
     <div class="color-controls">
      <input
       type="color"
       class="color-picker"
       aria-label="Pick app color"
       value={validColor}
       oninput={(e) => { accentColor = e.currentTarget.value; }}
      />
      <input
       id="brand-color-hex"
       bind:value={accentColor}
       maxlength="7"
       pattern={'#[0-9a-fA-F]{6}'}
       placeholder="#fa383f"
       required
      />
     </div>
     <div class="color-swatches" role="group" aria-label="Color presets">
      {#each BRAND_COLOR_PRESETS as preset}
       <button
        type="button"
        class="swatch"
        class:selected={validColor === preset.value}
        style:--swatch={preset.value}
        aria-label={preset.name}
        aria-pressed={validColor === preset.value}
        title={`${preset.name} (${preset.value})`}
        onclick={() => { accentColor = preset.value; }}
       ></button>
      {/each}
     </div>
     <small>Used for buttons, links, active states, and the website feedback widget. Light and dark surfaces adapt automatically.</small>
    </div>

    <label>
     <span>Sign-in headline</span>
     <textarea bind:value={loginHeadline} rows="2" maxlength="120" required placeholder={'Small observations.\nBetter experiences.'}></textarea>
    </label>

    <label>
     <span>Sign-in subtitle</span>
     <textarea bind:value={loginSubtitle} rows="2" maxlength="240" placeholder="Capture what needs attention. Keep the page, the people, and the conversation together."></textarea>
    </label>

    <label class="visitor-toggle brand-checkbox">
     <input type="checkbox" bind:checked={logoIncludesName} />
     <span>Custom logo already includes the app name (hide text beside logo)</span>
    </label>

    <div class="brand-actions">
     <button disabled={brandBusy}>{brandBusy ? 'Saving…' : 'Save branding'}</button>
     <button type="button" class="secondary" disabled={brandBusy} onclick={resetBranding}>Reset to defaults</button>
    </div>
   </form>

   <div class="asset-section">
    <h2>Custom logo</h2>
    <div class="asset-row">
     <div class="asset-box logo-box">
      {#if branding.logoUrl}
       <img src={branding.logoUrl} alt="Current custom logo" />
      {:else}
       <span class="asset-placeholder">◈ Default mark</span>
      {/if}
     </div>
     <div class="asset-controls">
      <input
       bind:this={logoInput}
       type="file"
       accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
       disabled={brandBusy}
       aria-label="Upload custom logo"
       onchange={(e) => uploadAsset('logo', e)}
      />
      {#if branding.logoUrl}
       <button type="button" class="secondary" disabled={brandBusy} onclick={() => removeAsset('logo')}>Remove logo</button>
      {/if}
      <small>PNG, JPEG, WebP, GIF, or SVG up to 1 MB.</small>
     </div>
    </div>
   </div>

   <div class="asset-section">
    <h2>Custom favicon</h2>
    <div class="asset-row">
     <div class="asset-box favicon-box">
      {#if branding.faviconUrl}
       <img src={branding.faviconUrl} alt="Current custom favicon" />
      {:else if branding.logoUrl}
       <img src={branding.logoUrl} alt="Favicon using custom logo" />
      {:else}
       <span class="asset-placeholder">◈</span>
      {/if}
     </div>
     <div class="asset-controls">
      <input
       bind:this={faviconInput}
       type="file"
       accept="image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,image/webp,image/gif,image/jpeg"
       disabled={brandBusy}
       aria-label="Upload custom favicon"
       onchange={(e) => uploadAsset('favicon', e)}
      />
      {#if branding.faviconUrl}
       <button type="button" class="secondary" disabled={brandBusy} onclick={() => removeAsset('favicon')}>Remove favicon</button>
      {/if}
      <small>Optional browser tab icon up to 256 KB (PNG, ICO, SVG, WebP, GIF, or JPEG). Falls back to your custom logo when unset.</small>
     </div>
    </div>
   </div>
  </div>
 {:else}
  <p class="section-lead">Ask a workspace administrator to customize the app name, colors, logo, and sign-in screen.</p>
 {/if}
</section>

<style>
 .brand-preview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  flex-wrap: wrap;
  padding: 16px 18px;
  margin: 0 0 24px;
  border: 1px solid var(--fn-border);
  border-radius: 10px;
  background: var(--fn-soft);
 }

 .brand-preview-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
 }

 .brand-preview-mark {
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.5px;
  color: #242428;
 }

 .brand-preview-ws {
  font-size: 9px;
  letter-spacing: 1.4px;
  text-transform: uppercase;
  color: #696971;
 }

 .brand-preview-right {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
 }

 .brand-preview-link {
  font-size: 13px;
  font-weight: 600;
  color: var(--fn-accent-ink);
  text-decoration: underline;
 }

 .brand-preview-pill {
  display: inline-block;
  padding: 7px 12px;
  border-radius: 7px;
  font-size: 12px;
  font-weight: 600;
  background: var(--fn-accent);
  color: var(--fn-accent-contrast);
 }

 .color-field {
  margin: 0 0 20px;
 }

 .color-field label {
  margin: 0 0 6px;
 }

 .color-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: 220px;
 }

 .color-picker {
  width: 44px !important;
  height: 40px;
  padding: 3px !important;
  cursor: pointer;
  flex-shrink: 0;
 }

 .color-swatches {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin: 10px 0 8px;
 }

 .swatch {
  width: 28px;
  height: 28px;
  padding: 0 !important;
  margin: 0 !important;
  border-radius: 50% !important;
  background: var(--swatch) !important;
  border: 2px solid var(--fn-surface) !important;
  box-shadow: 0 0 0 1px var(--fn-border);
  cursor: pointer;
 }

 .swatch.selected {
  box-shadow: 0 0 0 2px var(--fn-ink);
 }

 .swatch:focus-visible {
  outline: 2px solid var(--fn-focus);
  outline-offset: 2px;
 }

 .brand-checkbox {
  margin: 16px 0 20px !important;
  font-weight: 500;
 }

 .brand-actions {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 8px;
 }

 .asset-section {
  margin-top: 28px;
  padding-top: 24px;
  border-top: 1px solid var(--fn-border);
 }

 .asset-section h2 {
  margin: 0 0 12px;
  font-size: 15px;
 }

 .asset-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  flex-wrap: wrap;
 }

 .asset-box {
  display: grid;
  place-items: center;
  border: 1px solid var(--fn-border);
  border-radius: 10px;
  background: var(--fn-canvas);
  padding: 10px;
  flex-shrink: 0;
 }

 .logo-box {
  min-width: 140px;
  max-width: 200px;
  height: 64px;
 }

 .logo-box img {
  max-width: 100%;
  max-height: 44px;
  object-fit: contain;
 }

 .favicon-box {
  width: 56px;
  height: 56px;
 }

 .favicon-box img {
  width: 32px;
  height: 32px;
  object-fit: contain;
 }

 .asset-placeholder {
  font-size: 12px;
  color: var(--fn-muted);
 }

 .asset-controls {
  flex: 1;
  min-width: 200px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
 }

 .asset-controls input[type='file'] {
  padding: 8px;
 }
</style>
