import type { FilePin } from '../file-feedback.js';
import { runStoreRequest, STORE_PENDING_FEEDBACK } from './handles-db.js';

type PendingItem = {
 id: string;
 organizationId: string;
 projectId: string;
 fileId: string;
 userId: string;
 createdAt: string;
 status: 'pending' | 'failed';
 retryCount: number;
 lastError?: string;
 serverFailures?: number;
 retryAfter?: number;
};

export type PendingCreateReport = PendingItem & {
 kind: 'create_report';
 payload: {
  projectId: string;
  proofId?: string;
  title: string;
  description: string;
  environment: string;
  clientMutationId: string;
  screenshot?: string;
  screenshotPin?: {
   x: number;
   y: number;
   width?: number;
   height?: number;
  };
  fileFeedback: {
   fileId: string;
   relativePath: string;
   revisionNumber: number;
   fingerprint: string;
   pin: FilePin | null;
  };
 };
};

export type PendingAddComment = PendingItem & {
 reportId: string;
 kind: 'add_comment';
 payload: {
  body: string;
  clientMutationId?: string;
  replyToId?: string;
  action?: 'approve';
 };
};

export type PendingUpdateReport = PendingItem & {
 reportId: string;
 kind: 'update_report';
 payload: Record<string, unknown>;
};

export type PendingFeedbackItem = PendingCreateReport | PendingAddComment | PendingUpdateReport;

export interface PendingFeedbackStorage {
 list(organizationId: string, projectId: string, userId: string): Promise<PendingFeedbackItem[]>;
 put(item: PendingFeedbackItem): Promise<void>;
 remove(id: string): Promise<void>;
}

export class MemoryPendingFeedbackStorage implements PendingFeedbackStorage {
 private items = new Map<string, PendingFeedbackItem>();

 async list(organizationId: string, projectId: string, userId: string): Promise<PendingFeedbackItem[]> {
  return [...this.items.values()]
   .filter(item => item.organizationId === organizationId && item.projectId === projectId && item.userId === userId)
   .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
 }

 async put(item: PendingFeedbackItem): Promise<void> {
  this.items.set(item.id, structuredClone(item));
 }

 async remove(id: string): Promise<void> {
  this.items.delete(id);
 }
}

export const indexedDbFeedbackStorage: PendingFeedbackStorage = {
 async list(organizationId: string, projectId: string, userId: string): Promise<PendingFeedbackItem[]> {
  const rows: PendingFeedbackItem[] = await runStoreRequest(STORE_PENDING_FEEDBACK, 'readonly',
   store => store.index('byUserProject').getAll([organizationId, userId, projectId]));
  return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
 },

 async put(item) {
  await runStoreRequest(STORE_PENDING_FEEDBACK, 'readwrite', store => store.put(item));
 },

 async remove(id) {
  await runStoreRequest(STORE_PENDING_FEEDBACK, 'readwrite', store => store.delete(id));
 }
};

export function createOfflineId(prefix = 'offline'): string {
 const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
 return prefix === 'offline' ? `offline:${id}` : `offline:${prefix}:${id}`;
}

export function isOfflineId(id: string): boolean {
 return id.startsWith('offline:');
}

export function isTransientConnectivityError(error: unknown, status?: number): boolean {
 if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
 if (typeof status === 'number') {
  return status === 0 || status === 408 || status === 429 || status >= 500;
 }
 if (error instanceof TypeError) return true; // fetch() network failure
 const name = (error as { name?: string })?.name || '';
 if (name === 'AbortError' || name === 'NetworkError') return true;
 const msg = ((error as { message?: string })?.message || '').toLowerCase();
 return (
  msg.includes('failed to fetch') ||
  msg.includes('networkerror') ||
  msg.includes('network error') ||
  msg.includes('load failed') ||
  msg.includes('service unavailable') ||
  msg.includes('unexpected server response (5')
 );
}

export type SyncApiResult = { ok: true; data: any } | { ok: false; status: number; error: string };
export type SyncExecutor = (path: string, method: 'POST' | 'PATCH', body: unknown) => Promise<SyncApiResult>;

export async function defaultSyncExecutor(
 path: string,
 method: 'POST' | 'PATCH',
 body: unknown,
 account?: string
): Promise<SyncApiResult> {
 try {
  const response = await fetch('/api/' + path, {
   method,
   headers: { 'Content-Type': 'application/json', ...(account ? { 'X-Feedback-Account': account } : {}) },
   body: JSON.stringify(body)
  });
  let data: any;
  try {
   data = await response.json();
  } catch {}
  if (response.ok) {
   if (!data || typeof data !== 'object' || Array.isArray(data) ||
    (path === 'reports' && method === 'POST' && (typeof data._id !== 'string' || !data._id))) {
    return { ok: false, status: 502, error: 'Unexpected server response. Please try again.' };
   }
   return { ok: true, data };
  }
  return {
   ok: false,
   status: response.status,
   error: typeof data?.error === 'string' ? data.error : `Request failed (${response.status})`
  };
 } catch (cause) {
  return {
   ok: false,
   status: 0,
   error: (cause as Error)?.message || 'Network unavailable'
  };
 }
}

export type FlushOutcome = {
 synced: number;
 remaining: number;
 failed: number;
 offline: boolean;
 createdReportMap: Record<string, string>;
};

type FlushOptions = {
 storage?: PendingFeedbackStorage;
 executor?: SyncExecutor;
 includeFailed?: boolean;
};

const localLocks = new Map<string, Promise<unknown>>();
const syncedOfflineReportIds = new Map<string, string>();
const MAX_SYNCED_ID_CACHE = 200;

export function resolveSyncedReportId(reportId: string): string {
 return syncedOfflineReportIds.get(reportId) ?? reportId;
}

function rememberSyncedReportId(offlineId: string, serverId: string) {
 syncedOfflineReportIds.set(offlineId, serverId);
 if (syncedOfflineReportIds.size > MAX_SYNCED_ID_CACHE) {
  const oldest = syncedOfflineReportIds.keys().next().value;
  if (oldest !== undefined) syncedOfflineReportIds.delete(oldest);
 }
}

export async function withQueueLock<T>(
 organizationId: string, projectId: string, userId: string, run: () => Promise<T>
): Promise<T> {
 const key = `feedback:${organizationId}:${projectId}:${userId}`;
 if (globalThis.navigator?.locks) return navigator.locks.request(key, run);
 const pending = (localLocks.get(key) ?? Promise.resolve()).then(run, run);
 localLocks.set(key, pending);
 try {
  return await pending;
 } finally {
  if (localLocks.get(key) === pending) localLocks.delete(key);
 }
}

export function flushPendingFeedback(
 organizationId: string, projectId: string, userId: string, options: FlushOptions = {}
): Promise<FlushOutcome> {
 return withQueueLock(organizationId, projectId, userId, () => flushQueue(organizationId, projectId, userId, options));
}

async function flushQueue(
 organizationId: string, projectId: string, userId: string, options: FlushOptions
): Promise<FlushOutcome> {
 const storage = options.storage ?? indexedDbFeedbackStorage;
 const executor: SyncExecutor = options.executor ?? ((path, method, body) =>
  defaultSyncExecutor(path, method, body, userId + ':' + organizationId));
 const list = async () => (await storage.list(organizationId, projectId, userId))
  .filter(item => item.userId === userId && item.organizationId === organizationId && item.projectId === projectId);
 const items = await list();
 const createdReportMap: Record<string, string> = {};
 let synced = 0;
 let offline = false;

 for (const item of items) {
  if (item.status === 'failed' && !options.includeFailed) continue;
  if (!options.includeFailed && item.retryAfter && item.retryAfter > Date.now()) continue;
  let result: SyncApiResult;
  if (item.kind === 'create_report') {
   result = await executor('reports', 'POST', item.payload);
   if (result.ok) {
    const serverId = result.data?._id;
    if (typeof serverId !== 'string' || !serverId) {
     result = { ok: false, status: 502, error: 'Missing report ID in server response.' };
    } else {
     createdReportMap[item.id] = serverId;
     rememberSyncedReportId(item.id, serverId);
     // Persist dependencies before removing their idempotent parent, including replies added during POST.
     for (const queued of await list()) {
      if (queued.kind !== 'create_report' && queued.reportId === item.id) {
       await storage.put({ ...queued, reportId: serverId });
      }
     }
     for (const queued of items) {
      if (queued.kind !== 'create_report' && queued.reportId === item.id) queued.reportId = serverId;
     }
    }
   }
  } else {
   if (isOfflineId(item.reportId)) {
    const parent = items.find(candidate => candidate.kind === 'create_report' && candidate.id === item.reportId);
    if (parent?.status === 'pending') continue;
    await storage.put({
     ...item,
     status: 'failed',
     retryCount: item.retryCount + 1,
     lastError: parent ? 'Parent feedback item failed to sync.' : 'Parent feedback item is no longer queued.',
     retryAfter: undefined
    });
    continue;
   }
   const path = 'reports/' + encodeURIComponent(item.reportId);
   result = item.kind === 'add_comment'
    ? await executor(path + '/comments', 'POST', {
      ...item.payload, clientMutationId: item.payload.clientMutationId ?? item.id
     })
    : await executor(path, 'PATCH', item.payload);
  }
  if (result.ok) {
   await storage.remove(item.id);
   synced++;
   continue;
  }

  if (result.status === 401 || result.status === 409) {
   offline = true;
   break;
  }
  const serverFailures = result.status >= 500 ? (item.serverFailures ?? 0) + 1 : 0;
  const retry = serverFailures < 5 && isTransientConnectivityError(new Error(result.error), result.status);
  item.status = retry ? 'pending' : 'failed';
  await storage.put({
   ...item, retryCount: item.retryCount + 1,
   serverFailures, lastError: result.error,
   retryAfter: retry && serverFailures ? Date.now() + 15000 * 2 ** (serverFailures - 1) : undefined
  });
  if (retry) {
   offline = true;
   break;
  }
 }

 const remaining = await list();
 return { synced, remaining: remaining.length, failed: remaining.filter(i => i.status === 'failed').length, offline, createdReportMap };
}

export function pendingCreateToOptimisticReport(
 item: PendingCreateReport,
 reporterId: string,
 mediaKind: string,
 mimeType: string
): Record<string, any> {
 return {
  _id: item.id,
  projectId: item.projectId,
  title: item.payload.title,
  description: item.payload.description,
  status: 'open',
  environment: item.payload.environment,
  reporterId,
  assigneeIds: [],
  requiredApproverIds: [],
  approvals: [],
  feedbackNumber: '…',
  createdAt: item.createdAt,
  updatedAt: item.createdAt,
  commentCount: 0,
  _pendingSync: true,
  _syncStatus: item.status,
  _syncError: item.lastError,
  fileFeedback: {
   ...item.payload.fileFeedback,
   mediaKind,
   mimeType
  }
 };
}
