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
  const nativeApi = origin === null && (route.id === '/mcp/[...path]' || route.id === '/api/v1/[...path]' || route.id === '/oauth/register');
  const exchange = route.id === '/oauth/token' && request.method === 'POST'
   && type === 'application/x-www-form-urlencoded' && origin === null;
  if (!nativeApi && !exchange && origin !== new URL(process.env.APP_ORIGIN || url.origin).origin) {
   return new Response('Cross-site form submissions are forbidden', { status: 403 });
  }
 }
 return resolve(event);
};
