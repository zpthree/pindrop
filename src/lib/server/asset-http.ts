import { isHttpError, json } from '@sveltejs/kit';
import { asProblem } from './billing-adapter.js';
import { Problem } from './policy.js';

export const BASE_HEADERS: Record<string, string> = {
 'Cache-Control': 'no-store',
 'X-Content-Type-Options': 'nosniff',
 'Referrer-Policy': 'no-referrer'
};

export function handleAssetError(cause: unknown, label?: string): Response {
 const problem = asProblem(cause);
 if (problem) {
  const headers = problem.status === 413 ? { ...BASE_HEADERS, Connection: 'close' } : BASE_HEADERS;
  return json({ error: problem.message, code: problem.code }, { status: problem.status, headers });
 }
 if (isHttpError(cause)) {
  return json({ error: cause.body.message || 'Request failed' }, { status: cause.status, headers: BASE_HEADERS });
 }
 if (label) console.error(label, cause instanceof Error ? cause.name : 'unknown');
 return json({ error: 'Service unavailable; check private server configuration' }, { status: 503, headers: BASE_HEADERS });
}

export async function readBoundedBody(request: Request, limit: number, limitLabel: string, emptyLabel: string) {
 const rawLength = request.headers.get('content-length');
 const contentLength = rawLength !== null && rawLength.trim() !== '' ? Number(rawLength) : NaN;
 if (Number.isFinite(contentLength) && contentLength > limit) {
  throw new Problem(413, limitLabel);
 }
 const reader = request.body?.getReader();
 if (!reader) throw new Problem(400, emptyLabel);
 let size = 0;
 const chunks: Uint8Array[] = [];
 while (true) {
  const { done, value } = await reader.read().catch(cause => {
   if (cause?.status === 413) {
    const detail = String(cause?.text || cause?.message || '');
    if (
     /BODY_SIZE_LIMIT|exceeds limit of/i.test(detail) &&
     (!Number.isFinite(contentLength) || contentLength <= limit) &&
     size <= limit
    ) {
     console.error(`Upload rejected by server BODY_SIZE_LIMIT below route limit (${limit} bytes):`, detail);
     throw new Problem(413, 'Upload exceeds the server’s configured request size limit.', 'SERVER_BODY_LIMIT');
    }
    throw new Problem(413, limitLabel);
   }
   throw cause;
  });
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

export async function readBoundedForm(request: Request, limit: number) {
 const bytes = await readBoundedBody(request, limit, 'Form too large', 'Missing form data');
 try {
  return await new Response(bytes, { headers: request.headers }).formData();
 } catch {
  throw new Problem(400, 'Invalid form data');
 }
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
