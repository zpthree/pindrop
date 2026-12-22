import { pendingApproverIds, resolveBlockReason } from '#lib/app/feedback.ts';
import type { FileMediaKind, FileSourceKind } from '#lib/file-feedback.ts';
import type { PendingAddComment, PendingFeedbackItem } from '#lib/files/offline-queue.ts';

export type ViewerFile = {
 _id: string;
 source?: FileSourceKind;
 projectId: string;
 proofId?: string | null;
 relativePath: string;
 name: string;
 mimeType: string;
 mediaKind: FileMediaKind;
 size: number;
 currentRevision: number;
 currentFingerprint: string;
 status?: 'active' | 'deleted';
};

export type ViewerMediaSource =
 | { status: 'loading' }
 | { status: 'ready'; key: string; pdfData?: Uint8Array; pdfUrl?: string; mediaUrl?: string }
 | { status: 'error'; message: string }
 | { status: 'unavailable' };

// Page-only notes on older uploads have no fileFeedback. The viewer supplies
// their revisionFileId when the file is part of a revision history.
export function feedbackFileId(report: Record<string, any>, currentFileId: string): string {
 return report.revisionFileId ?? report.fileFeedback?.fileId ?? currentFileId;
}

export function reportRecordFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 const cached = cache[report._id]?.report;
 if (!cached || new Date(report.updatedAt).getTime() > new Date(cached.updatedAt).getTime()) return report;
 return cached;
}

export function commentsFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 return (cache[report._id]?.activity || []).filter((item: any) => !item.kind && !item.deletedAt);
}

export function commentThreadsFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
 const repliesByParent = new Map<string, Record<string, any>[]>();
 for (const item of items) {
  if (!item.parentId || item.deletedAt) continue;
  const list = repliesByParent.get(item.parentId) ?? [];
  list.push(item);
  repliesByParent.set(item.parentId, list);
 }
 return items
  .filter((item: any) => !item.parentId && (!item.deletedAt || (repliesByParent.get(item._id)?.length ?? 0) > 0))
  .map((root: any) => ({
   root,
   replies: repliesByParent.get(root._id) ?? []
  }));
}

export function commentAuthorsFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
 return new Map<string, string>(items.map((item: any) => [item._id, item.authorId]));
}

export function pendingThreadRootId(
 replyToId: string | undefined,
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 if (!replyToId) return '';
 const items = (cache[report._id]?.activity || []).filter((item: any) => !item.kind);
 const target = items.find((item: any) => item._id === replyToId);
 return target ? (target.parentId ?? target._id) : '';
}

export function pendingCommentsFor(reportId: string, items: PendingFeedbackItem[]) {
 return items.filter((i): i is PendingAddComment => i.kind === 'add_comment' && i.reportId === reportId);
}

export function resolveBlockReasonFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>
) {
 const rec = reportRecordFor(report, cache);
 return resolveBlockReason(pendingApproverIds(rec).length);
}

export function commentCountFor(
 report: Record<string, any>,
 cache: Record<string, Record<string, any>>,
 items: PendingFeedbackItem[]
) {
 const queued = pendingCommentsFor(report._id, items).length;
 if (cache[report._id]) return commentsFor(report, cache).length + queued;
 return (typeof report.commentCount === 'number' ? report.commentCount : 0) + queued;
}

export function assigneeSummary(
 ids: string[],
 userById: (id: string) => Record<string, any> | null
) {
 if (!ids.length) return 'Assign';
 const first = userById(ids[0]);
 const label = (first?.firstName || first?.name || first?.username || first?.email || 'Assigned').split(/\s+/)[0];
 return ids.length > 1 ? `${label} +${ids.length - 1}` : label;
}
