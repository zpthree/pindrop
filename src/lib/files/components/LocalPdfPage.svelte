<script lang="ts">
 import { onMount, onDestroy } from 'svelte';
 import { selectArea, type PinPosition } from '#lib/pin-selection.ts';
 import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';

 export let doc: PDFDocumentProxy;
 export let number: number;
 export let zoom: number;
 export let placing = false;
 export let retain = false;
 export let ready: (number: number, canvas: HTMLCanvasElement | null) => void;
 export let visible: (number: number, ratio: number) => void;
 export let place: (position: PinPosition, number: number) => void;
 export let failed: (message: string) => void;

 let sheet: HTMLDivElement;
 let canvas: HTMLCanvasElement;
 let page: PDFPageProxy | undefined;
 let width = 600;
 let height = 800;
 let near = false;
 let rendered = false;
 let task: RenderTask | undefined;
 let version = 0;
 let destroyed = false;

 $: needed = near || retain;
 $: if (needed) void render(zoom);
 else release();

 function release() {
  version++;
  task?.cancel();
  task = undefined;
  if (rendered) ready(number, null);
  rendered = false;
  if (canvas) {
   canvas.width = 0;
   canvas.height = 0;
  }
  page?.cleanup();
  page = undefined;
 }

 async function render(scale: number) {
  const current = ++version;
  const previous = task;
  previous?.cancel();
  ready(number, null);
  rendered = false;
  try {
   if (previous) await previous.promise.catch(() => {});
   if (current !== version || destroyed) return;
   const loaded = page || (await doc.getPage(number));
   if (current !== version || destroyed) return;
   page = loaded;
   const natural = page.getViewport({ scale: 1 });
   width = natural.width;
   height = natural.height;
   const viewport = page.getViewport({ scale });
   const ratio = Math.min(window.devicePixelRatio || 1, 2, 3000 / Math.max(viewport.width, viewport.height));
   if (!canvas) return;
   canvas.width = Math.round(viewport.width * ratio);
   canvas.height = Math.round(viewport.height * ratio);
   const ctx = canvas.getContext('2d');
   if (!ctx) return;
   task = page.render({
    canvas,
    canvasContext: ctx,
    viewport,
    transform: [ratio, 0, 0, ratio, 0, 0]
   });
   await task.promise;
   if (current === version && !destroyed) {
    rendered = true;
    ready(number, canvas);
   }
  } catch (cause) {
   if (current === version && !destroyed && (cause as Error).name !== 'RenderingCancelledException') {
    failed((cause as Error).message || 'Could not render PDF page.');
   }
  }
 }

 function picker(node: HTMLElement, _active: boolean) {
  const selection = selectArea(node, node, () => placing && rendered, (_, area) => place(area, number), 'var(--fn-accent)');
  return {
   update(enabled: boolean) {
    if (!enabled) selection.cancel();
   },
   destroy: selection.destroy
  };
 }

 function click(event: MouseEvent) {
  if (!placing || !rendered) return;
  const rect = sheet.getBoundingClientRect();
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  place(
   {
    x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp((event.clientY - rect.top) / rect.height)
   },
   number
  );
 }

 onMount(() => {
  const root = sheet.closest('.workspace');
  const observer = new IntersectionObserver(
   (entries) => {
    near = entries[0].isIntersecting;
   },
   { root, rootMargin: '800px' }
  );
  observer.observe(sheet);
  const tracker = new IntersectionObserver(
   (entries) => visible(number, entries[0].intersectionRatio),
   { root, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] }
  );
  tracker.observe(sheet);
  return () => {
   observer.disconnect();
   tracker.disconnect();
  };
 });

 onDestroy(() => {
  destroyed = true;
  version++;
  task?.cancel();
  ready(number, null);
 });
</script>

<!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
<div
 bind:this={sheet}
 class="sheet"
 class:placing
 id={'pdf-page-' + number}
 style:width={width * zoom + 'px'}
 style:height={height * zoom + 'px'}
 use:picker={placing}
 onclick={click}
>
 <canvas width="0" height="0" bind:this={canvas} aria-label={'PDF page ' + number}></canvas>
 {#if !rendered}<span class="loading">Loading page {number}…</span>{/if}
 <slot />
</div>

<style>
 .sheet {
  position: relative;
  margin: 0 auto 24px;
  background: white;
  box-shadow: 0 3px 18px #0003;
  flex-shrink: 0;
 }
 .placing {
  cursor: crosshair;
  touch-action: none;
 }
 canvas {
  width: 100%;
  height: 100%;
  display: block;
 }
 .loading {
  position: absolute;
  top: 20px;
  left: 20px;
  color: #555;
  font-size: 13px;
 }
</style>
