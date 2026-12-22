import type { PinPosition } from './pin-selection.js';

export type FileMediaKind = 'image' | 'pdf' | 'video' | 'audio' | 'other';
export type ProjectFileStatus = 'active' | 'deleted';
export type FileRevisionEvent = 'created' | 'modified' | 'renamed' | 'restored' | 'deleted';
export type FolderConnectionKind = 'folder' | 'files';

export type FilePin = PinPosition & {
 pageNumber?: number;
 timestamp?: number;
};

// A screenshot can come from another page or revision without moving the pin.
export type FileScreenshotSource = {
 fileId: string;
 revisionNumber: number;
 pageNumber?: number;
};

export type FileSourceKind = 'local' | 'upload';

// A proof can group different files. Each connected file still has its own
// scan history, and each upload keeps its original URL and bytes.
export type ProofFileRevision = {
 rootId: string;
 number: number;
 fileId: string;
 source: FileSourceKind;
 name: string;
 addedAt: string | Date;
 addedBy: string;
};

export type RevisionChoice = Pick<ProofFileRevision, 'fileId' | 'source' | 'name'> & {
 size: number;
 createdAt: string;
};

export function proofFileHistory(revisions: ProofFileRevision[] = [], fileId: string) {
 const entry = revisions.find(rev => rev.fileId === fileId);
 return entry ? revisions.filter(rev => rev.rootId === entry.rootId) : [];
}

export function indexProofRevisions(revisions: ProofFileRevision[] = []) {
 const histories = new Map<string, ProofFileRevision[]>();
 const byFile = new Map<string, ProofFileRevision[]>();
 for (const rev of revisions) {
  const history = histories.get(rev.rootId) ?? [];
  history.push(rev);
  histories.set(rev.rootId, history);
  byFile.set(rev.fileId, history);
 }
 return byFile;
}

export type FileFeedbackMeta = {
 source?: FileSourceKind;
 fileId: string;
 connectionId?: string | null;
 proofId?: string | null;
 relativePath: string;
 fingerprint: string;
 revisionNumber: number;
 mediaKind: FileMediaKind;
 mimeType: string;
 pin: FilePin;
};

export type FolderConnectionRecord = {
 _id: string;
 projectId: string;
 proofId: string | null;
 label: string;
 kind: FolderConnectionKind;
 createdBy: string;
 createdAt: string;
 updatedAt: string;
 lastSyncedAt?: string | null;
 lastSyncedBy?: string | null;
 fileCount: number;
 projectName?: string;
 proofTitle?: string | null;
 proofNumber?: number | null;
 activeFileCount?: number;
 deletedFileCount?: number;
 openFeedbackCount?: number;
 totalFeedbackCount?: number;
};

export type FileRevisionRecord = {
 revision: number;
 event: FileRevisionEvent;
 relativePath: string;
 previousPath?: string;
 fingerprint: string;
 size: number;
 lastModified: number;
 mimeType: string;
 detectedAt: string | Date;
 detectedBy: string;
};

export type ProjectFileMeta = {
 width?: number;
 height?: number;
 pageCount?: number;
 duration?: number;
};

export type ProjectFileRecord = {
 _id: string;
 projectId: string;
 connectionId?: string | null;
 connectionDeleted?: boolean;
 proofId?: string | null;
 connectionLabel?: string;
 connectionKind?: FolderConnectionKind;
 projectName?: string;
 proofTitle?: string | null;
 proofNumber?: number | null;
 relativePath: string;
 name: string;
 folder: string;
 mimeType: string;
 mediaKind: FileMediaKind;
 size: number;
 lastModified: number;
 currentFingerprint: string;
 currentRevision: number;
 status: ProjectFileStatus;
 previousPaths: string[];
 meta?: ProjectFileMeta;
 revisions?: FileRevisionRecord[];
 createdAt: string;
 updatedAt: string;
 deletedAt?: string | null;
 lastSeenAt: string;
 lastSyncedBy: string;
 openFeedbackCount?: number;
 totalFeedbackCount?: number;
 feedbackByRevision?: Record<string, number>;
};

export type SyncFileEntry = {
 relativePath: string;
 mimeType?: string;
 size: number;
 lastModified: number;
 fingerprint: string;
 meta?: ProjectFileMeta;
};

export type SyncSummary = {
 added: number;
 modified: number;
 renamed: number;
 deleted: number;
 restored: number;
 unchanged: number;
};

export const SHA256_RE = /^[a-f0-9]{64}$/;
export const MAX_RELATIVE_PATH_LENGTH = 1024;
export const MAX_SYNC_ENTRIES = 5000;

export function normalizeRelativePath(raw: unknown): string {
 if (typeof raw !== 'string') throw new Error('Relative path must be a string');
 const normalized = raw
  .replace(/\\/g, '/')
  .replace(/^(\.\/)+/, '')
  .replace(/^\/+/, '')
  .replace(/\/+/g, '/')
  .replace(/\/+$/, '');
 if (!normalized || normalized.length > MAX_RELATIVE_PATH_LENGTH) {
  throw new Error('Invalid relative file path');
 }
 if (/[\x00-\x1f\x7f]/.test(normalized)) {
  throw new Error('Relative path contains invalid characters');
 }
 const segments = normalized.split('/');
 for (const segment of segments) {
  if (!segment || segment === '.' || segment === '..') {
   throw new Error('Relative path must not contain traversal segments');
  }
 }
 return segments.join('/');
}

export function fileNameOf(relativePath: string): string {
 const idx = relativePath.lastIndexOf('/');
 return idx === -1 ? relativePath : relativePath.slice(idx + 1);
}

export function parentFolderOf(relativePath: string): string {
 const idx = relativePath.lastIndexOf('/');
 return idx === -1 ? '' : relativePath.slice(0, idx);
}

export function fileExtensionOf(nameOrPath: string): string {
 const base = fileNameOf(nameOrPath);
 const dot = base.lastIndexOf('.');
 if (dot <= 0 || dot === base.length - 1) return '';
 return base.slice(dot + 1).toLowerCase();
}

export function projectFilePageUrl(relativePath: string): string {
 const safe = normalizeRelativePath(relativePath);
 const encoded = safe.split('/').map(segment => encodeURIComponent(segment)).join('/');
 return 'file:///' + encoded;
}

export function folderViewerUrl(projectId: string, fileId?: string, pinId?: string, connectionId?: string): string {
 const params = new URLSearchParams();
 if (projectId) params.set('projectId', projectId);
 if (connectionId) params.set('connectionId', connectionId);
 if (fileId) params.set('file', fileId);
 if (pinId) params.set('pin', pinId);
 const qs = params.toString();
 return '/folders' + (qs ? '?' + qs : '');
}

export function fileViewerUrl(
 fileId: string,
 options?: { pinId?: string; source?: FileSourceKind; proofId?: string }
): string {
 const params = new URLSearchParams();
 if (options?.pinId) params.set('pin', options.pinId);
 if (options?.proofId) params.set('proofId', options.proofId);
 const qs = params.toString();
 const base = options?.source === 'upload'
  ? `/files/${encodeURIComponent(fileId)}`
  : `/folders/view/${encodeURIComponent(fileId)}`;
 return base + (qs ? '?' + qs : '');
}

export function formatFileSize(bytes: number): string {
 if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
 if (bytes < 1024) return `${bytes} B`;
 const units = ['KB', 'MB', 'GB', 'TB'];
 let value = bytes / 1024;
 let idx = 0;
 while (value >= 1024 && idx < units.length - 1) {
  value /= 1024;
  idx++;
 }
 return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[idx]}`;
}

export function shortFingerprint(hash: string): string {
 return typeof hash === 'string' && hash.length >= 8 ? hash.slice(0, 8) : '';
}

export function formatTimestamp(seconds: number): string {
 if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
 const whole = Math.floor(seconds);
 const mins = Math.floor(whole / 60);
 const secs = whole % 60;
 return `${mins}:${String(secs).padStart(2, '0')}`;
}
