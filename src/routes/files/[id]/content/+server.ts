import { error } from '@sveltejs/kit';
import { Problem } from '#lib/server/policy.ts';
import { readUpload, streamUploadContent } from '#lib/server/uploads.ts';
import type { RequestHandler } from './$types';

const serve: RequestHandler = async (event) => {
 const { store, file, reviewLabel } = await readUpload(event, true);
 try {
  return await streamUploadContent(event.request, store, file, reviewLabel);
 } catch (cause) {
  if (cause instanceof Problem) error(cause.status, cause.message);
  throw cause;
 }
};

export { serve as GET, serve as HEAD };
