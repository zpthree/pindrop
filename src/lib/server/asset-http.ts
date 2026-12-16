import { json } from '@sveltejs/kit';
import { Problem } from './policy.js';

export const BASE_HEADERS: Record<string, string> = {
 'Cache-Control': 'no-store',
 'X-Content-Type-Options': 'nosniff',
 'Referrer-Policy': 'no-referrer'
};

export function handleAssetError(cause: unknown): Response {
 if (cause instanceof Problem) {
  const headers = cause.status === 413 ? { ...BASE_HEADERS, Connection: 'close' } : BASE_HEADERS;
  return json({ error: cause.message }, { status: cause.status, headers });
 }
 if (cause && typeof cause === 'object' && 'status' in cause && 'body' in cause) {
  const status = Number((cause as { status: number }).status) || 500;
  const body = (cause as { body?: { message?: string } }).body;
  return json({ error: body?.message || 'Request failed' }, { status, headers: BASE_HEADERS });
 }
 return json({ error: 'Service unavailable; check private server configuration' }, { status: 503, headers: BASE_HEADERS });
}

export async function readBoundedBody(request: Request, limit: number, limitLabel: string, emptyLabel: string) {
 if (Number(request.headers.get('content-length')) > limit) {
  throw new Problem(413, limitLabel);
 }
 const reader = request.body?.getReader();
 if (!reader) throw new Problem(400, emptyLabel);
 let size = 0;
 const chunks: Uint8Array[] = [];
 while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  size += value.length;
  if (size > limit) {
   await reader.cancel().catch(() => {});
   throw new Problem(413, limitLabel);
  }
  chunks.push(value);
 }
 if (!size) throw new Problem(400, emptyLabel);
 return Buffer.concat(chunks, size);
}

export function binaryAssetResponse(asset: { bytes: Buffer; type: string }): Response {
 return new Response(new Uint8Array(asset.bytes), {
  status: 200,
  headers: {
   ...BASE_HEADERS,
   'Content-Type': asset.type,
   'Content-Length': String(asset.bytes.length),
   'Content-Disposition': 'inline',
   'Content-Security-Policy': "default-src 'none'; sandbox",
   'Cache-Control': 'private, no-store',
   'X-Robots-Tag': 'noindex, nofollow'
  }
 });
}
