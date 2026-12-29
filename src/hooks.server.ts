import { building } from '$app/env';
import { getStore } from '#lib/server/db.ts';
import { mediaType } from '#lib/server/media-type.ts';
import type { Handle } from '@sveltejs/kit/hooks';

const formTypes = new Set([
 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'text/ping', 'application/x-sveltekit-formdata'
]);

export const handle: Handle = async ({ event, resolve }) => {
 const { request, route, url } = event;
 const origin = request.headers.get('origin');
 const type = mediaType(request);
 if ((!type || formTypes.has(type)) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
  // Native clients can omit Origin. These handlers ignore session cookies and
  // enforce their own method, authentication and media-type requirements.
  const nativeApi = origin === null && (route.id === '/mcp/[...path]' || route.id === '/api/v1/[...path]' || route.id === '/oauth/register' || route.id === '/api/billing/webhook');
  const exchange = route.id === '/oauth/token' && request.method === 'POST'
   && type === 'application/x-www-form-urlencoded' && origin === null;
  if (!nativeApi && !exchange && origin !== new URL(process.env.APP_ORIGIN || url.origin).origin) {
   return new Response('Cross-site form submissions are forbidden', { status: 403, headers: { 'X-Content-Type-Options': 'nosniff' } });
  }
 }
 const response = await resolve(event);
 const { headers } = response;
 if (!headers.has('X-Content-Type-Options')) headers.set('X-Content-Type-Options', 'nosniff');
 if (/^text\/html(?:\s*;|$)/i.test(headers.get('Content-Type') ?? '')) {
  const policy = headers.get('Content-Security-Policy');
  if (policy === null) headers.set('Content-Security-Policy', "frame-ancestors 'none'");
  // The visitor widget permits its parent via CSP. A blanket DENY would conflict.
  if (!headers.has('X-Frame-Options') && (policy === null || /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/i.test(policy))) {
   headers.set('X-Frame-Options', 'DENY');
  }
 }
 return response;
};

// Start the persistent mail queue on Node startup, even before the first request.
export function init() {
 if (building || !process.env.MONGODB_URI) return;
 let stopped = false;
 let delay = 15_000;
 let retry: ReturnType<typeof setTimeout>;
 process.once('sveltekit:shutdown', () => { stopped = true; clearTimeout(retry); });
 function start() {
  void getStore().catch(cause => {
   if (stopped) return;
   const name = cause instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(cause.name) ? cause.name : 'unknown';
   console.error('Could not initialize notification worker', name);
   retry = setTimeout(start, delay).unref();
   delay = Math.min(delay * 2, 60_000);
  });
 }
 start();
}
