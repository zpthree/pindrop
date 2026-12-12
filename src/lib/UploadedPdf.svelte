<script lang="ts">
 import {onMount,onDestroy} from 'svelte';
 import type {PDFPageProxy,PDFDocumentProxy,PDFDocumentLoadingTask,RenderTask} from 'pdfjs-dist/legacy/build/pdf.mjs';
 import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
 export let source:string;
 let canvas:HTMLCanvasElement,doc:PDFDocumentProxy|undefined,loadingTask:PDFDocumentLoadingTask|undefined,renderTask:RenderTask|undefined;
 let page=1,total=0,busy=true,error='',destroyed=false;
 async function render(number:number){
  if(!doc||destroyed)return;busy=true;error='';
  let sheet:PDFPageProxy|undefined;
  try{
   sheet=await doc.getPage(number);if(destroyed)return;
   const natural=sheet.getViewport({scale:1}),viewport=sheet.getViewport({scale:Math.min(1.5,3000/Math.max(natural.width,natural.height))});
   canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
   renderTask=sheet.render({canvas,canvasContext:canvas.getContext('2d')!,viewport});await renderTask.promise;page=number;
  }catch(cause){if(!destroyed)error=(cause as Error).message;}finally{renderTask=undefined;sheet?.cleanup();if(!destroyed)busy=false;}
 }
 onMount(()=>{void (async()=>{
  try{
   const {getDocument,GlobalWorkerOptions}=await import('pdfjs-dist/legacy/build/pdf.mjs');if(destroyed)return;GlobalWorkerOptions.workerSrc=workerUrl;
   const assets=new URL('/pdf-assets/',location.origin).href;
   loadingTask=getDocument({url:source,wasmUrl:assets+'wasm/',cMapUrl:assets+'cmaps/',cMapPacked:true,standardFontDataUrl:assets+'standard_fonts/'});
   doc=await loadingTask.promise;if(destroyed)return;
   total=doc.numPages;await render(1);
  }catch(cause){if(!destroyed){error=(cause as Error).message;busy=false;}}
 })();});
 onDestroy(()=>{destroyed=true;renderTask?.cancel();void loadingTask?.destroy().catch(()=>{});});
</script>
<nav aria-label="PDF pages"><button disabled={busy||page<=1} onclick={()=>render(page-1)}>Previous</button><span>Page {page} of {total||'…'}</span><button disabled={busy||page>=total} onclick={()=>render(page+1)}>Next</button></nav>
{#if busy}<p role="status">Loading PDF…</p>{/if}{#if error}<p role="alert">Could not preview this PDF: {error}. Use Open original file to download it.</p>{/if}
<canvas bind:this={canvas} aria-label={'PDF page '+page} hidden={!!error}></canvas>
<style>nav{display:flex;gap:16px;align-items:center;justify-content:center;margin-bottom:20px}button{padding:8px 12px;border:1px solid var(--fn-border);background:var(--fn-surface);color:var(--fn-ink);cursor:pointer}button:disabled{opacity:.5}canvas{display:block;max-width:100%;height:auto;margin:auto;background:white;box-shadow:0 2px 12px #0002}canvas[hidden]{display:none}[role=alert]{color:var(--fn-error-ink)}</style>
