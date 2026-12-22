import assert from 'node:assert/strict';
import { resolveObjectURL } from 'node:buffer';
import { test } from 'node:test';
import { localMediaUrl } from '../src/lib/files/local-media.js';
import { LocalThumbnailCache } from '../src/lib/files/thumbnails.js';

test('local SVG previews expose only bounded PNGs and revoke the decoder URL on success and failure', async t => {
 const previous = globalThis.document;
 const cache = new LocalThumbnailCache();
 t.after(() => {
  cache.dispose();
  globalThis.document = previous;
 });
 let source = '';
 let failDecode = false;
 const sizes: number[][] = [];
 const image = {
  naturalWidth: 8000, naturalHeight: 4000,
  onload() {}, onerror() {},
  set src(url: string) {
   source = url;
   assert.equal(resolveObjectURL(source)?.type, 'image/svg+xml');
   if (failDecode) this.onerror();
   else this.onload();
  }
 };
 const canvas = {
  width: 0, height: 0,
  getContext: () => ({
   drawImage(input: unknown, x: number, y: number, width: number, height: number) {
    assert.equal(input, image);
    assert.equal(resolveObjectURL(source), undefined);
    assert.deepEqual([x, y, width, height], [0, 0, canvas.width, canvas.height]);
    sizes.push([width, height]);
   }
  }),
  toBlob(done: BlobCallback, type: string) {
   assert.equal(type, 'image/png');
   done(new Blob(['raster'], { type }));
  }
 };
 globalThis.document = { createElement: (tag: string) => tag === 'img' ? image : canvas } as unknown as Document;

 const file = new File(['<svg/>'], 'diagram.SVG');
 const url = await localMediaUrl(file);
 try {
  assert.equal(resolveObjectURL(url)?.type, 'image/png');
 } finally {
  URL.revokeObjectURL(url);
 }
 const byMime = new File(['<svg/>'], 'drawing', { type: 'image/svg+xml' });
 const handle = { getFile: async () => byMime } as FileSystemFileHandle;
 const thumbnail = await cache.generate('drawing', 'image', handle);
 assert.ok(thumbnail);
 assert.equal(resolveObjectURL(thumbnail)?.type, 'image/png');
 assert.deepEqual(sizes, [[2048, 1024], [320, 160]]);
 cache.dispose();
 assert.equal(resolveObjectURL(thumbnail), undefined);

 failDecode = true;
 await assert.rejects(localMediaUrl(file), /decode/);
 assert.equal(resolveObjectURL(source), undefined);
});
