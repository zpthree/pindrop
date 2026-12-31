import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { readBoundedBody } from '#lib/server/asset-http.ts';
import { getStore } from '#lib/server/db.ts';
import { Problem } from '#lib/server/policy.ts';
import { defaultErrorCode, publicApiHeaders } from '#lib/server/public-api.ts';
import { MAX_UPLOAD, storeUploadWithCallback, uploadPageUrl } from '#lib/server/uploads.ts';
import type { IssueVideo } from '#lib/server/store.ts';

type AttachOutcome = {
 created: boolean;
 video: Omit<IssueVideo, 'externalId'>;
};

const handleError = (cause: unknown) => {
 const headers = { ...publicApiHeaders };
 const known = cause instanceof Problem;
 if (!known) console.error('Video upload token failure', cause instanceof Error ? cause.name : 'unknown');
 const status = known ? cause.status : 503;
 return json(
  {
   error: known ? cause.message : 'Service unavailable; check private server configuration',
   code: known ? (cause.code || defaultErrorCode(status)) : 'SERVICE_UNAVAILABLE'
  },
  { status, headers: status === 413 ? { ...headers, Connection: 'close' } : headers }
 );
};

export const OPTIONS: RequestHandler = async () => new Response(null, { status: 204, headers: { ...publicApiHeaders } });

export const POST: RequestHandler = async (event) => {
 const headers = { ...publicApiHeaders };
 try {
  const root = await getStore();
  const ipKey = 'video-upload-ip:' + event.getClientAddress();
  await root.assertNotRateLimited(ipKey, 60, 15 * 60e3);
  let consumed;
  try {
   consumed = await root.consumeVideoUploadToken(event.params.token || '');
  } catch (cause) {
   if (cause instanceof Problem && [400, 401, 402].includes(cause.status)) {
    await root.rate(ipKey, 60, 15 * 60e3);
   }
   throw cause;
  }
  const { tokenDoc, apiKey, user, store } = consumed;
  const canRead = apiKey.scopes.includes('issues:read');
  await store.rate('video-upload:' + apiKey._id, 60, 60 * 60e3);
  const bytes = await readBoundedBody(event.request, MAX_UPLOAD, 'Files must be 100 MB or smaller', 'Choose a video file');
  const portal = new URL(process.env.APP_ORIGIN || 'http://localhost:5173').origin;

  if (tokenDoc.issueId) {
   const targetIssueId = tokenDoc.issueId;
   const runAttachUpload = () => storeUploadWithCallback<AttachOutcome>(store, {
    projectId: tokenDoc.projectId,
    name: tokenDoc.filename,
    bytes,
    createdBy: String(user._id),
    videoOnly: true,
    beforeStore: async () => {
     const check = await store.checkReportVideoAttachment(targetIssueId, {
      projectId: tokenDoc.projectId,
      externalId: tokenDoc.externalId
     });
     if (check.existing) {
      return { shortCircuit: true, result: { created: false, video: check.existing } };
     }
     return { shortCircuit: false };
    },
    afterInsert: async (saved) => {
     const attached = await store.attachReportVideoUnlocked(user, targetIssueId, {
      fileId: saved.id,
      caption: tokenDoc.caption,
      externalId: tokenDoc.externalId
     });
     return { keep: attached.created, result: attached };
    }
   });
   const { uploaded, result } = tokenDoc.externalId
    ? await store.withVideoAttachClaim(targetIssueId, tokenDoc.externalId, runAttachUpload)
    : await runAttachUpload();
   const outcome = result!;
   const issueUrl = `${portal}/issues/${targetIssueId}`;
   if (outcome.created && uploaded) {
    return json(
     {
      created: true,
      fileId: uploaded.id,
      name: uploaded.name,
      mimeType: uploaded.type,
      size: uploaded.size,
      viewerUrl: uploaded.page,
      page: uploaded.page,
      issueId: targetIssueId,
      issueUrl,
      attached: true
     },
     { status: 201, headers }
    );
   }
   if (canRead) {
    const winner = outcome.video;
    const viewerUrl = uploadPageUrl(winner.fileId);
    return json(
     {
      created: false,
      fileId: winner.fileId,
      name: winner.name,
      mimeType: winner.mimeType,
      size: winner.size,
      viewerUrl,
      page: viewerUrl,
      issueId: targetIssueId,
      issueUrl,
      attached: true
     },
     { status: 200, headers }
    );
   }
   return json(
    {
     created: false,
     issueId: targetIssueId,
     issueUrl,
     attached: true
    },
    { status: 200, headers }
   );
  }

  const { uploaded } = await storeUploadWithCallback(store, {
   projectId: tokenDoc.projectId,
   name: tokenDoc.filename,
   bytes,
   createdBy: String(user._id),
   videoOnly: true
  });
  if (!uploaded) throw new Problem(503, 'Could not store upload');
  return json(
   {
    created: true,
    fileId: uploaded.id,
    name: uploaded.name,
    mimeType: uploaded.type,
    size: uploaded.size,
    viewerUrl: uploaded.page,
    page: uploaded.page
   },
   { status: 201, headers }
  );
 } catch (cause) {
  return handleError(cause);
 }
};

export const fallback: RequestHandler = () =>
 json(
  { error: 'Method not allowed', code: 'METHOD_NOT_ALLOWED' },
  { status: 405, headers: { ...publicApiHeaders, Allow: 'POST, OPTIONS' } }
 );
