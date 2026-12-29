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
 export let sized: ((number: number, width: number, height: number) => void) | undefined = undefined;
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
 let mounted = false;

 $: needed = near || retain;
 let pageDoc = doc;
 let pageNumber = number;
 $: updatePage(doc, number, zoom, needed, mounted);

 function updatePage(nextDoc: PDFDocumentProxy, nextNumber: number, scale: number, needed: boolean, mounted: boolean) {
  if (!mounted || destroyed) return;
  if (pageDoc !== nextDoc || pageNumber !== nextNumber) {
   release();
   pageDoc = nextDoc;
   pageNumber = nextNumber;
   width = 600;
   height = 800;
  }
  if (needed) void render(scale);
  else release();
 }

 async function release() {
  const current = ++version;
  const activeTask = task;
  const activePage = page;
  const activeCanvas = canvas;
  page = undefined;
  activeTask?.cancel();
  if (rendered) ready(pageNumber, null);
  rendered = false;
  // Keep the task visible to a replacement render until it releases the canvas.
  if (activeTask) await activeTask.promise.catch(() => {});
  if (activePage !== page) activePage?.cleanup();
  if (current === version && activeCanvas) {
   activeCanvas.width = 0;
   activeCanvas.height = 0;
  }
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
   if (current !== version || destroyed) {
    if (loaded !== page) loaded.cleanup();
    return;
   }
   page = loaded;
   const natural = page.getViewport({ scale: 1 });
   width = natural.width;
   height = natural.height;
   sized?.(number, width, height);
   const viewport = page.getViewport({ scale });
   const ratio = Math.min(window.devicePixelRatio || 1, 2, 3000 / Math.max(viewport.width, viewport.height));
   if (!canvas) return;
   canvas.width = Math.round(viewport.width * ratio);
   canvas.height = Math.round(viewport.height * ratio);
   const ctx = canvas.getContext('2d');
   if (!ctx) return;
   const rendering = page.render({
    canvas,
    canvasContext: ctx,
    viewport,
    transform: [ratio, 0, 0, ratio, 0, 0]
   });
   task = rendering;
   try {
    await rendering.promise;
   } finally {
    if (task === rendering) task = undefined;
   }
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
  if (!(rect.width > 0 && rect.height > 0)) return;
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
  mounted = true;
  const root = sheet.closest('.workspace');
  const observer = new IntersectionObserver(
   (entries) => {
    near = entries.at(-1)?.isIntersecting ?? false;
   },
   { root, rootMargin: '800px' }
  );
  observer.observe(sheet);
  const tracker = new IntersectionObserver(
   (entries) => visible(number, entries.at(-1)?.intersectionRatio ?? 0),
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
  release();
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
