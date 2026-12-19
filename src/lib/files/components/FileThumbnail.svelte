<script lang="ts">
 import type { FileMediaKind } from '#lib/file-feedback.ts';
 import type { LocalThumbnailCache } from '#lib/files/thumbnails.ts';

 export let fingerprint: string;
 export let mediaKind: FileMediaKind;
 export let name: string;
 export let localHandle: FileSystemFileHandle | undefined = undefined;
 export let thumbnails: LocalThumbnailCache;
 export let compact = false;

 let src: string | null = null;
 let sequence = 0;
 $: loadThumbnail(fingerprint, mediaKind, localHandle, thumbnails);

 function loadThumbnail(key: string, kind: FileMediaKind, handle: FileSystemFileHandle | undefined, cache: LocalThumbnailCache) {
  const request = ++sequence;
  src = handle ? cache.get(key) ?? null : null;
  if (!handle || src || (kind !== 'image' && kind !== 'pdf')) return;
  void cache.generate(key, kind, handle).then(url => {
   if (sequence === request) src = url;
  });
 }
</script>

<div class="thumb-box" class:compact class:has-image={Boolean(src)} data-kind={mediaKind}>
 {#if src}
  <img {src} alt={name} loading="lazy" onerror={(event) => {
   const failed = event.currentTarget.getAttribute('src') || '';
   thumbnails.evict(fingerprint, failed);
   if (src === failed) src = null;
  }} />
  {#if mediaKind === 'pdf'}
   <span class="thumb-type-tag">PDF</span>
  {/if}
 {:else}
  <div class="thumb-placeholder" aria-hidden="true">
   {#if mediaKind === 'image'}
    <svg width={compact ? 18 : 28} height={compact ? 18 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
     <rect x="3" y="3" width="18" height="18" rx="3" />
     <circle cx="8.5" cy="8.5" r="1.5" />
     <path d="m21 15-5-5L5 21" />
    </svg>
   {:else if mediaKind === 'pdf'}
    <svg width={compact ? 18 : 28} height={compact ? 18 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
     <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
     <path d="M14 2v6h6M8 13h8M8 17h5" />
    </svg>
   {:else if mediaKind === 'video'}
    <svg width={compact ? 18 : 28} height={compact ? 18 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
     <rect x="2" y="5" width="15" height="14" rx="2" />
     <path d="m17 10 5-3v10l-5-3Z" />
    </svg>
   {:else if mediaKind === 'audio'}
    <svg width={compact ? 18 : 28} height={compact ? 18 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
     <path d="M9 18V5l12-2v13" />
     <circle cx="6" cy="18" r="3" />
     <circle cx="18" cy="16" r="3" />
    </svg>
   {:else}
    <svg width={compact ? 18 : 28} height={compact ? 18 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
     <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
     <path d="M14 2v6h6" />
    </svg>
   {/if}
   {#if !compact}
    <span class="thumb-kind-label">{mediaKind.toUpperCase()}</span>
   {/if}
  </div>
 {/if}
</div>

<style>
 .thumb-box {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border-radius: calc(var(--fn-radius) - 2px);
  background: var(--fn-canvas);
  border: 1px solid var(--fn-border);
  color: var(--fn-muted);
 }
 .thumb-box.compact {
  width: 44px;
  height: 36px;
  aspect-ratio: auto;
  flex-shrink: 0;
  border-radius: 6px;
 }
 .thumb-box img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
 }
 .thumb-box[data-kind='pdf'].has-image img {
  object-fit: contain;
  background: #fff;
 }
 .thumb-placeholder {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
 }
 .thumb-kind-label {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.8px;
 }
 .thumb-type-tag {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 2px 6px;
  border-radius: 4px;
  background: #181414cc;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.5px;
 }
 .thumb-box.compact .thumb-type-tag {
  display: none;
 }
</style>
