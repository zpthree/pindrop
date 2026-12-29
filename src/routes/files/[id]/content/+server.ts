import { GridFSBucket } from 'mongodb';
import { Readable } from 'node:stream';
import { error } from '@sveltejs/kit';
import { checkAsset, openAsset } from '#lib/server/r2.ts';
import { readUpload, UPLOAD_BUCKET } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

type ByteRange = { start: number; end: number };

function parseRange(header: string | null, size: number): ByteRange | 'invalid' | null {
 if (!header || !size) return null;
 const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
 if (!match) return null;
 const [, rawStart, rawEnd] = match;
 if (!rawStart && !rawEnd) return 'invalid';
 let start: number;
 let end: number;
 if (!rawStart) {
  const suffix = Number(rawEnd);
  if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
  start = Math.max(0, size - suffix);
  end = size - 1;
 } else {
  start = Number(rawStart);
  end = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'invalid';
  end = Math.min(end, size - 1);
 }
 return { start, end };
}

const serve: RequestHandler = async (event) => {
 const head = event.request.method === 'HEAD';
 const { store, file, reviewLabel } = await readUpload(event, true);
 const filename = encodeURIComponent(reviewLabel || file.name).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase());
 const size = Number(file.size);
 const baseHeaders: Record<string, string> = {
  'Content-Type': file.type,
  'Accept-Ranges': 'bytes',
  'Content-Disposition': `inline; filename*=UTF-8''${filename}`,
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Robots-Tag': 'noindex, nofollow'
 };

 const range = parseRange(event.request.headers.get('range'), size);
 if (range === 'invalid') {
  return new Response(null, {
   status: 416,
   headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` }
  });
 }

 const headers = range
  ? { ...baseHeaders, 'Content-Length': String(range.end - range.start + 1), 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }
  : { ...baseHeaders, 'Content-Length': String(size) };
 const status = range ? 206 : 200;

 if (file.gridfsId) {
  const stored = await store.db.collection(UPLOAD_BUCKET + '.files').findOne(
   { _id: file.gridfsId, 'metadata.organizationId': store.organizationId },
   { projection: { _id: 1 } }
  );
  if (!stored) error(404, 'File not found');
  if (head) return new Response(null, { status, headers });
  const bucket = new GridFSBucket(store.db, { bucketName: UPLOAD_BUCKET });
  const stream = range
   ? bucket.openDownloadStream(file.gridfsId, { start: range.start, end: range.end + 1 })
   : bucket.openDownloadStream(file.gridfsId);
  return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers });
 }

 if (!file.bytes) error(404, 'File not found');
 if (file.bytes.r2Key) {
  try {
   if (head) {
    await checkAsset(file.bytes);
    return new Response(null, { status, headers });
   }
   const stream = await openAsset(file.bytes, range);
   return new Response(stream.transformToWebStream(), { status, headers });
  } catch {
   error(503, 'File storage is unavailable');
  }
 }
 if (head) return new Response(null, { status, headers });
 const raw = new Uint8Array(file.bytes.buffer, file.bytes.buffer.byteOffset, file.bytes.length());
 const body = range ? raw.subarray(range.start, range.end + 1) : raw;
 return new Response(body, { status, headers });
};

export { serve as GET, serve as HEAD };
