import { error, fail } from '@sveltejs/kit';
import { readBoundedForm } from '#lib/server/asset-http.ts';
import { DEFAULT_BRANDING } from '#lib/branding.ts';
import type { ProofFileRevision } from '#lib/file-feedback.ts';
import { classifyFile } from '#lib/files/registry.ts';
import { isSiteOwner, requiresSubscription } from '#lib/server/organizations.ts';
import { filePinInput, Problem, reviewEmailHint, textInput } from '#lib/server/policy.ts';
import { presentUser } from '#lib/server/store.ts';
import { readUpload, uploadPageUrl } from '#lib/server/uploads.ts';
import type { Actions, PageServerLoad } from './$types';

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export const load: PageServerLoad = async (event) => {
 // Native form posts need an Origin even before hydration. Keep the review URL private.
 event.setHeaders({
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'strict-origin',
  'X-Robots-Tag': 'noindex, nofollow'
 });
 event.depends('app:file-viewer', 'app:workspace');

 const { file, token, reviewLabel, user, organization, store } = await readUpload(event);
 const id = String(file._id);
 const page = uploadPageUrl(id);

 if (user && organization && !token) {
  const [detail, branding] = await Promise.all([
   store.uploadDetail(id, { proofId: event.url.searchParams.get('proofId') || undefined }).catch(cause => {
    if (cause instanceof Problem) error(cause.status, cause.message);
    throw cause;
   }),
   store.getBranding()
  ]);
  const siteOwner = isSiteOwner(user.email, organization);
  return plain({
   mode: 'workspace' as const,
   account: user._id + ':' + store.organizationId,
   branding,
   user: presentUser(user),
   siteOwner,
   showBilling: organization.role === 'admin' && requiresSubscription(organization.id),
   organization,
   file: detail.file,
   history: detail.history,
   canRevise: detail.canRevise,
   proof: detail.proof,
   activeProof: detail.activeProof,
   project: detail.project,
   reports: detail.reports,
   mentionable: detail.mentionable,
   users: detail.users,
   initialPinId: event.url.searchParams.get('pin') || '',
   review: null as string | null,
   reviewerEmail: ''
  });
 }

 const [foundProof, fullBranding] = await Promise.all([
  store.findActiveProofForPage(String(file.projectId), page, token),
  store.getBranding()
 ]);
 const branding = {
  ...DEFAULT_BRANDING,
  appName: fullBranding.appName,
  accentColor: fullBranding.accentColor
 };
 const descriptor = classifyFile(String(file.name || ''), String(file.type || ''));
 const displayName = String(reviewLabel || file.name || 'Uploaded file');

 return {
  mode: 'review' as const,
  history: [],
  canRevise: false,
  account: null as string | null,
  branding,
  user: null as (ReturnType<typeof presentUser> & { _id: string }) | null,
  siteOwner: false,
  showBilling: false,
  organization: null as { id: string; name?: string; role?: string } | null,
  file: {
   _id: id,
   source: 'upload' as const,
   projectId: String(file.projectId),
   proofId: null as string | null,
   relativePath: displayName,
   name: displayName,
   mimeType: String(file.type || 'application/octet-stream'),
   mediaKind: descriptor.kind,
   size: typeof file.size === 'number' ? file.size : 0,
   currentRevision: foundProof?.fileRevisions?.find((rev: ProofFileRevision) => rev.fileId === id)?.number ?? 1,
   currentFingerprint: '',
   status: 'active' as const
  },
  proof: null as { _id: string; title: string; proofNumber: number; status: string } | null,
  activeProof: foundProof ? { title: String(foundProof.title || '') } : null,
  project: null as { _id: string; name: string } | null,
  reports: [] as Record<string, any>[],
  mentionable: [] as Record<string, any>[],
  users: [] as Record<string, any>[],
  initialPinId: '',
  review: token,
  reviewerEmail: token ? reviewEmailHint(event.url) : ''
 };
};

export const actions: Actions = {
 default: async (event) => {
  const { store, file, token, user } = await readUpload(event);
  try {
   await store.rate(`file-feedback:${event.getClientAddress()}`, 20, 15 * 60e3);
   const form = await readBoundedForm(event.request, 3_100_000);
   if (user && form.get('account') !== user._id + ':' + store.organizationId) {
    error(409, 'Your account changed. Reopen this file to leave feedback.');
   }
   const separateIssue = form.get('separateIssue') === 'on';
   const requireChanges = form.get('requireChanges') === 'on';

   const rawPin = form.get('pin');
   let fileFeedback: Record<string, unknown> | undefined;
   if (typeof rawPin === 'string' && rawPin.trim()) {
    let parsed: unknown;
    try {
     parsed = JSON.parse(rawPin);
    } catch {
     throw new Problem(400, 'Invalid pin position');
    }
    const pin = filePinInput(parsed);
    if (pin) {
     fileFeedback = { source: 'upload', fileId: String(file._id), pin };
    }
   }

   const rawScreenshot = form.get('screenshot');
   const screenshot = typeof rawScreenshot === 'string' && rawScreenshot.trim() ? rawScreenshot : undefined;

   const input = {
    title: textInput(form.get('title'), 'summary', 200),
    description: textInput(form.get('description') || '', 'details', 10000, 0),
    name: form.get('name'),
    email: form.get('email'),
    separateIssue,
    requireChanges,
    review: token,
    ...(fileFeedback ? { fileFeedback } : {}),
    ...(screenshot ? { screenshot } : {})
   };
   const page = uploadPageUrl(String(file._id));
   const projectId = String(file.projectId);
   const outcome: any = user
    ? await store.submitPageFeedback(user, projectId, page, { ...input, environment: 'review' })
    : await store.uploadGuestFeedback(projectId, page, input);

   if (outcome.kind === 'proof_comment') {
    return { success: true, kind: 'proof_comment' as const, report: null };
   }
   return {
    success: true,
    kind: 'issue' as const,
    report: plain({
     _id: String(outcome._id),
     title: String(outcome.title || ''),
     description: String(outcome.description || ''),
     feedbackNumber: outcome.feedbackNumber,
     fileFeedback: outcome.fileFeedback ?? null
    })
   };
  } catch (cause) {
   if (cause instanceof Problem && cause.status === 413) event.setHeaders({ Connection: 'close' });
   if (cause instanceof Problem) return fail(cause.status, { error: cause.message });
   throw cause;
  }
 }
};
