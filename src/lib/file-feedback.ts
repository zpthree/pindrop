import type { PinPosition } from './pin-selection.js';

export type FileMediaKind = 'image' | 'pdf' | 'video' | 'audio' | 'other';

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

export type FileSourceKind = 'upload';

// A proof can group uploaded files, and each upload keeps its original URL and bytes.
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
 proofId?: string | null;
 relativePath: string;
 fingerprint: string;
 revisionNumber: number;
 mediaKind: FileMediaKind;
 mimeType: string;
 pin: FilePin;
};

export function fileExtensionOf(nameOrPath: string): string {
 const idx = nameOrPath.lastIndexOf('/');
 const base = idx === -1 ? nameOrPath : nameOrPath.slice(idx + 1);
 const dot = base.lastIndexOf('.');
 if (dot <= 0 || dot === base.length - 1) return '';
 return base.slice(dot + 1).toLowerCase();
}

export function fileViewerUrl(
 fileId: string,
 options?: { pinId?: string; source?: FileSourceKind; proofId?: string }
): string {
 const params = new URLSearchParams();
 if (options?.pinId) params.set('pin', options.pinId);
 if (options?.proofId) params.set('proofId', options.proofId);
 const qs = params.toString();
 return `/files/${encodeURIComponent(fileId)}` + (qs ? '?' + qs : '');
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

export function formatTimestamp(seconds: number): string {
 if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
 const whole = Math.floor(seconds);
 const mins = Math.floor(whole / 60);
 const secs = whole % 60;
 return `${mins}:${String(secs).padStart(2, '0')}`;
}
