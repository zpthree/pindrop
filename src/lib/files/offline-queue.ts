import type { FilePin } from '../file-feedback.js';
import { openHandlesDb, STORE_PENDING_FEEDBACK } from './handles-db.js';

export type PendingCreateReport = {
 id: string;
 organizationId: string;
 projectId: string;
 fileId: string;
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
 createdAt: string;
 status: 'pending' | 'failed';
 retryCount: number;
 lastError?: string;
};

export type PendingAddComment = {
 id: string;
 organizationId: string;
 projectId: string;
 fileId: string;
 reportId: string;
 kind: 'add_comment';
 payload: {
  body: string;
  replyToId?: string;
  action?: 'require_changes' | 'approve';
 };
 createdAt: string;
 status: 'pending' | 'failed';
 retryCount: number;
 lastError?: string;
};

export type PendingUpdateReport = {
 id: string;
 organizationId: string;
 projectId: string;
 fileId: string;
 reportId: string;
 kind: 'update_report';
 payload: Record<string, unknown>;
 createdAt: string;
 status: 'pending' | 'failed';
 retryCount: number;
 lastError?: string;
};

export type PendingFeedbackItem = PendingCreateReport | PendingAddComment | PendingUpdateReport;

export interface PendingFeedbackStorage {
 list(organizationId: string, projectId: string): Promise<PendingFeedbackItem[]>;
 put(item: PendingFeedbackItem): Promise<void>;
 remove(id: string): Promise<void>;
}

export class MemoryPendingFeedbackStorage implements PendingFeedbackStorage {
 private items = new Map<string, PendingFeedbackItem>();

 async list(organizationId: string, projectId: string): Promise<PendingFeedbackItem[]> {
  return [...this.items.values()]
   .filter(item => item.organizationId === organizationId && item.projectId === projectId)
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
 async list(organizationId: string, projectId: string): Promise<PendingFeedbackItem[]> {
  try {
   const db = await openHandlesDb();
   const rows = await new Promise<PendingFeedbackItem[]>((resolve, reject) => {
    const tx = db.transaction(STORE_PENDING_FEEDBACK, 'readonly');
    const store = tx.objectStore(STORE_PENDING_FEEDBACK);
    const req = store.index('byProject').getAll([organizationId, projectId]);
    req.onsuccess = () => resolve((req.result as PendingFeedbackItem[]) || []);
    req.onerror = () => reject(req.error);
   });
   db.close();
   return rows.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
   return [];
  }
 },

 async put(item: PendingFeedbackItem): Promise<void> {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_PENDING_FEEDBACK, 'readwrite');
   tx.objectStore(STORE_PENDING_FEEDBACK).put(item);
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error ?? new Error('Could not save offline feedback locally'));
  });
  db.close();
 },

 async remove(id: string): Promise<void> {
  try {
   const db = await openHandlesDb();
   await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PENDING_FEEDBACK, 'readwrite');
    tx.objectStore(STORE_PENDING_FEEDBACK).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
   });
   db.close();
  } catch {
   // Ignore cleanup errors.
  }
 }
};

export function createOfflineId(prefix = 'offline'): string {
 if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
  return `${prefix}:${crypto.randomUUID()}`;
 }
 return `${prefix}:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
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
 body: unknown
): Promise<SyncApiResult> {
 try {
  const response = await fetch('/api/' + path, {
   method,
   headers: { 'Content-Type': 'application/json' },
   body: JSON.stringify(body)
  });
  let data: any = {};
  try {
   data = await response.json();
  } catch {}
  if (response.ok) return { ok: true, data };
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

export async function flushPendingFeedback(
 organizationId: string,
 projectId: string,
 options: {
  storage?: PendingFeedbackStorage;
  executor?: SyncExecutor;
  includeFailed?: boolean;
 } = {}
): Promise<FlushOutcome> {
 const storage = options.storage ?? indexedDbFeedbackStorage;
 const executor = options.executor ?? defaultSyncExecutor;
 const items = await storage.list(organizationId, projectId);
 const createdReportMap: Record<string, string> = {};
 let synced = 0;
 let failed = 0;
 let offline = false;

 for (const item of items) {
  if (item.status === 'failed' && !options.includeFailed) {
   failed++;
   continue;
  }

  let result: SyncApiResult;
  if (item.kind === 'create_report') {
   result = await executor('reports', 'POST', item.payload);
   if (result.ok && result.data?._id) {
    createdReportMap[item.id] = String(result.data._id);
   }
  } else if (item.kind === 'add_comment') {
   const resolvedReportId = createdReportMap[item.reportId] ?? item.reportId;
   if (resolvedReportId.startsWith('offline:')) {
    // Parent report hasn't synced yet; keep waiting in order.
    continue;
   }
   result = await executor(`reports/${encodeURIComponent(resolvedReportId)}/comments`, 'POST', item.payload);
  } else {
   const resolvedReportId = createdReportMap[item.reportId] ?? item.reportId;
   if (resolvedReportId.startsWith('offline:')) {
    continue;
   }
   result = await executor(`reports/${encodeURIComponent(resolvedReportId)}`, 'PATCH', item.payload);
  }

  if (result.ok) {
   await storage.remove(item.id);
   synced++;
   // If a newly created report resolved an offline ID, rewrite any later queued items referencing it.
   if (item.kind === 'create_report' && createdReportMap[item.id]) {
    const serverId = createdReportMap[item.id];
    const rest = await storage.list(organizationId, projectId);
    for (const queued of rest) {
     if ((queued.kind === 'add_comment' || queued.kind === 'update_report') && queued.reportId === item.id) {
      await storage.put({ ...queued, reportId: serverId });
     }
    }
   }
   continue;
  }

  if (isTransientConnectivityError(new Error(result.error), result.status)) {
   await storage.put({
    ...item,
    status: 'pending',
    retryCount: item.retryCount + 1,
    lastError: result.error
   });
   offline = true;
   break; // Preserve FIFO ordering until connectivity returns.
  }

  // Deterministic 4xx failure: mark failed so user can review/retry/discard without blocking later items.
  await storage.put({
   ...item,
   status: 'failed',
   retryCount: item.retryCount + 1,
   lastError: result.error
  });
  failed++;
 }

 const remainingItems = await storage.list(organizationId, projectId);
 return {
  synced,
  remaining: remainingItems.length,
  failed: remainingItems.filter(i => i.status === 'failed').length,
  offline,
  createdReportMap
 };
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
