import type { Handle } from '@sveltejs/kit/hooks';

const formTypes = new Set([
 'application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain', 'application/x-sveltekit-formdata'
]);

export const handle: Handle = async ({ event, resolve }) => {
 const { request, route, url } = event;
 const origin = request.headers.get('origin');
 const type = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
 if (type && formTypes.has(type) && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
  // Native MCP clients omit Origin. This endpoint uses PKCE or a refresh
  // token and never reads the browser session. All other forms stay same-origin.
  const exchange = route.id === '/oauth/token' && request.method === 'POST'
   && type === 'application/x-www-form-urlencoded' && origin === null;
  if (!exchange && origin !== url.origin) {
   return new Response('Cross-site form submissions are forbidden', { status: 403 });
  }
 }
 return resolve(event);
};
