<script lang="ts">
 import { useConfirmation } from '#lib/app/ConfirmationDialog.svelte';
 import { createFormAction } from '#lib/app/action.ts';
 import FormMessages from '#lib/app/FormMessages.svelte';
 import { invalidate } from '$app/navigation';
 import BrandGlyph from '#lib/BrandGlyph.svelte';
 import defaultIcon from '#lib/pindrop.svg';
 import BrandMark from '#lib/BrandMark.svelte';
 import {
  BRAND_COLOR_PRESETS,
  DEFAULT_BRANDING,
  deriveBrandPalette,
  normalizeHexColor
 } from '#lib/branding.ts';
 import { api, updateImage } from '#lib/app/api.ts';

 const ask = useConfirmation();

 export let data;
 $: user = data.user;
 $: branding = data.branding ?? DEFAULT_BRANDING;

 const action = createFormAction();
 let { appName, accentColor, logoIncludesName } = data.branding ?? DEFAULT_BRANDING;
 let synced = { appName, accentColor, logoIncludesName };
 $: syncBrandingForm(branding, true);
 const assets = [
  { kind: 'logo', title: 'Custom logo', accept: 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml',
    hint: 'PNG, JPEG, WebP, GIF, or SVG up to 1 MB.' },
  { kind: 'favicon', title: 'Custom favicon', accept: 'image/png,image/x-icon,image/vnd.microsoft.icon,image/svg+xml,image/webp,image/gif,image/jpeg',
    hint: 'Optional browser tab icon up to 256 KB (PNG, ICO, SVG, WebP, GIF, or JPEG). Falls back to your custom logo when unset.' }
 ] as const;

 $: validColor = normalizeHexColor(accentColor) || DEFAULT_BRANDING.accentColor;
 $: previewPalette = deriveBrandPalette(validColor).light;
 $: previewBranding = {
  appName: appName.trim() || DEFAULT_BRANDING.appName,
  logoUrl: branding.logoUrl,
  logoIncludesName
 };

 function syncBrandingForm(source: typeof branding, preserveEdits = false) {
  if (!preserveEdits || appName === synced.appName) appName = source.appName;
  if (!preserveEdits || accentColor === synced.accentColor) accentColor = source.accentColor;
  if (!preserveEdits || logoIncludesName === synced.logoIncludesName) logoIncludesName = source.logoIncludesName;
  synced = { appName: source.appName, accentColor: source.accentColor, logoIncludesName: source.logoIncludesName };
 }

 async function saveBranding() {
  await action.run(async () => {
   const normalized = normalizeHexColor(accentColor);
   if (!normalized) throw new Error('Enter a valid 6-digit hex color such as #2563eb.');
   accentColor = normalized;
   const updated = await api('branding', 'PATCH', {
    appName,
    accentColor: normalized,
    logoIncludesName
   });
   syncBrandingForm(updated);
   await invalidate('app:branding');
   return 'Branding saved.';
  });
 }

 async function resetBranding() {
  if (!await ask({
   title: 'Reset branding?', message: 'The app name, accent color, logo and favicon will return to their defaults.',
   label: 'Reset branding'
  })) return;
  await action.run(async () => {
   const reset = await api('branding', 'DELETE', {});
   syncBrandingForm(reset);
   await invalidate('app:branding');
   return 'Branding reset to defaults.';
  });
 }

 async function uploadAsset(kind: 'logo' | 'favicon', event: Event) {
  const input = event.currentTarget as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  await action.run(async () => {
   const limit = kind === 'favicon' ? 256 * 1024 : 1024 * 1024;
   if (file.size > limit) {
    throw new Error(kind === 'favicon' ? 'Favicon must be 256 KB or smaller.' : 'Logo must be 1 MB or smaller.');
   }
   await updateImage('branding/' + kind, kind, file);
   await invalidate('app:branding');
   return kind === 'logo' ? 'Custom logo uploaded.' : 'Custom favicon uploaded.';
  });
  input.value = '';
 }

 async function removeAsset(kind: 'logo' | 'favicon') {
  if (!await ask({
   title: `Remove custom ${kind}?`, message: `You’ll need to upload the ${kind} again to restore it.`,
   label: `Remove ${kind}`
  })) return;
  await action.run(async () => {
   await updateImage('branding/' + kind, kind, null);
   await invalidate('app:branding');
   return kind === 'logo' ? 'Custom logo removed.' : 'Custom favicon removed.';
  });
 }
</script>

<section id="branding" class="settings-section" aria-labelledby="branding-heading">
 <h1 id="branding-heading">White-labeling</h1>
 {#if user.role === 'admin'}
  <p class="section-lead">Customize the app name, color, logo and favicon for this organization. The shared sign-in and access request pages always use pindrop branding.</p>

  <div class="settings-form-wide">
   <div
    class="brand-preview"
    aria-label="Branding preview"
    style:--fn-accent={previewPalette['--fn-accent']}
    style:--fn-accent-ink={previewPalette['--fn-accent-ink']}
    style:--fn-accent-contrast={previewPalette['--fn-accent-contrast']}
    style:--fn-ink={previewPalette['--fn-ink']}
    style:--fn-muted={previewPalette['--fn-muted']}
    style:--fn-soft={previewPalette['--fn-soft']}
    style:--fn-border={previewPalette['--fn-border']}
   >
    <div class="brand-preview-mark"><BrandMark branding={previewBranding} /></div>
    <div class="brand-preview-right">
     <span class="brand-preview-link">Sample link</span>
     <span class="brand-preview-pill">Primary button</span>
    </div>
   </div>

   <FormMessages error={$action.error} notice={$action.notice} />

   <form class="settings-form" onsubmit={(event) => { event.preventDefault(); saveBranding(); }}>
    <label>
     <span>App name</span>
     <input bind:value={appName} maxlength="60" required placeholder="pindrop" />
    </label>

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
       placeholder={DEFAULT_BRANDING.accentColor}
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

    <label class="visitor-toggle brand-checkbox">
     <input type="checkbox" bind:checked={logoIncludesName} />
     <span>Custom logo already includes the app name (hide text beside logo)</span>
    </label>

    <div class="form-actions">
     <button disabled={$action.busy}>{$action.busy ? 'Saving…' : 'Save branding'}</button>
     <button type="button" class="secondary" disabled={$action.busy} onclick={resetBranding}>Reset to defaults</button>
    </div>
   </form>

   {#each assets as asset}
    {@const url = asset.kind === 'logo' ? branding.logoUrl : branding.faviconUrl}
    <div class="subsection">
     <h2>{asset.title}</h2>
     <div class="asset-row">
      <div class="asset-box {asset.kind}-box">
       {#if url}
        <img src={url} alt={'Current custom ' + asset.kind} />
       {:else if asset.kind === 'logo'}
        <span class="asset-placeholder"><BrandGlyph size="24px" /> Default mark</span>
       {:else}
        <img src={branding.logoUrl || defaultIcon} alt={branding.logoUrl ? 'Favicon using custom logo' : 'Default pindrop favicon'} />
       {/if}
      </div>
      <div class="asset-controls">
       <input
        type="file"
        accept={asset.accept}
        disabled={$action.busy}
        aria-label={'Upload custom ' + asset.kind}
        onchange={(e) => uploadAsset(asset.kind, e)}
       />
       {#if url}
        <button type="button" class="secondary" disabled={$action.busy} onclick={() => removeAsset(asset.kind)}>Remove {asset.kind}</button>
       {/if}
       <small>{asset.hint}</small>
      </div>
     </div>
    </div>
   {/each}
  </div>
 {:else}
  <p class="section-lead">Ask a workspace administrator to customize the app name, colors and logo.</p>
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
  border-radius: var(--fn-radius);
  background: var(--fn-soft);
 }

 .brand-preview-mark {
  min-width: 0;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.5px;
  color: var(--fn-ink);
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
  border-radius: var(--fn-radius);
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

 .brand-checkbox {
  margin: 16px 0 20px !important;
  font-weight: 500;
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
  border-radius: var(--fn-radius);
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
  display: flex;
  align-items: center;
  gap: 6px;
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
