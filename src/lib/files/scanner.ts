import { MAX_SYNC_ENTRIES, normalizeRelativePath, type SyncFileEntry } from '../file-feedback.js';
import { inferMimeType } from './registry.js';
import { classifyDirectoryError, isFileSystemObserverSupported, type ReadableDirectoryHandle } from './handles-db.js';

export type LocalScannedFile = SyncFileEntry & {
 handle: FileSystemFileHandle;
};

export type DirectoryScanResult = {
 rootLabel: string;
 entries: LocalScannedFile[];
 handleMap: Map<string, FileSystemFileHandle>;
 truncated: boolean;
 skippedErrors: number;
 directoryErrors: number;
 fileErrors: number;
 complete: boolean;
 rootInaccessible: boolean;
 errorKind: 'drive_disconnected' | 'permission_denied' | null;
 errorMessage?: string;
};

export type ScanProgress = {
 scannedCount: number;
 currentPath: string;
};

const IGNORED_NAMES = new Set([
 '.git',
 '.svn',
 '.hg',
 '.DS_Store',
 'Thumbs.db',
 'desktop.ini',
 'node_modules',
 '.Spotlight-V100',
 '.Trashes'
]);

const FULL_HASH_LIMIT_BYTES = 8 * 1024 * 1024; // 8 MiB full hash; fast sampled SHA-256 above this (SMB-friendly)
const SAMPLE_SLICE_BYTES = 256 * 1024; // 256 KiB slices for large PDFs/media files
const HASH_CONCURRENCY = 4;

function shouldSkipName(name: string): boolean {
 if (!name || IGNORED_NAMES.has(name)) return true;
 if (name.startsWith('._') || name.startsWith('.~')) return true;
 if (name.startsWith('.') && name.length > 1) return true;
 return false;
}

export function bytesToHex(buffer: ArrayBuffer): string {
 const bytes = new Uint8Array(buffer);
 let hex = '';
 for (let i = 0; i < bytes.length; i++) {
  hex += bytes[i].toString(16).padStart(2, '0');
 }
 return hex;
}

export async function computeFileFingerprint(file: File): Promise<string> {
 if (file.size <= FULL_HASH_LIMIT_BYTES) {
  const data = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(digest);
 }
 // Large media files (e.g. >64 MiB video): hash size header + head, middle, and tail slices
 // so the browser never runs out of memory while still detecting content edits reliably.
 const head = await file.slice(0, SAMPLE_SLICE_BYTES).arrayBuffer();
 const midOffset = Math.max(0, Math.floor(file.size / 2 - SAMPLE_SLICE_BYTES / 2));
 const mid = await file.slice(midOffset, midOffset + SAMPLE_SLICE_BYTES).arrayBuffer();
 const tail = await file.slice(Math.max(0, file.size - SAMPLE_SLICE_BYTES), file.size).arrayBuffer();
 const header = new TextEncoder().encode(`pindrop-sampled-v1:${file.size}:`);
 const combined = new Uint8Array(header.byteLength + head.byteLength + mid.byteLength + tail.byteLength);
 let offset = 0;
 combined.set(header, offset);
 offset += header.byteLength;
 combined.set(new Uint8Array(head), offset);
 offset += head.byteLength;
 combined.set(new Uint8Array(mid), offset);
 offset += mid.byteLength;
 combined.set(new Uint8Array(tail), offset);
 const digest = await crypto.subtle.digest('SHA-256', combined.buffer);
 return bytesToHex(digest);
}

export type FingerprintCache = Map<string, { size: number; lastModified: number; fingerprint: string }>;

export async function scanDirectory(
 rootHandle: ReadableDirectoryHandle,
 options: {
  cache?: FingerprintCache;
  signal?: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
  maxFiles?: number;
 } = {}
): Promise<DirectoryScanResult> {
 const cache = options.cache ?? new Map();
 const maxFiles = Math.min(options.maxFiles ?? MAX_SYNC_ENTRIES, MAX_SYNC_ENTRIES);
 const entries: LocalScannedFile[] = [];
 const handleMap = new Map<string, FileSystemFileHandle>();
 const rootLabel = (rootHandle.name || 'Connected folder').replace(/[\\/]/g, '_').slice(0, 120);
 let truncated = false;
 let directoryErrors = 0;
 let fileErrors = 0;
 let rootInaccessible = false;
 let errorKind: 'drive_disconnected' | 'permission_denied' | null = null;
 let errorMessage: string | undefined;

 async function walk(dir: ReadableDirectoryHandle, prefix: string, ancestors: ReadableDirectoryHandle[] = []): Promise<void> {
  if (options.signal?.aborted) return;
  const children: Array<[string, FileSystemHandle]> = [];
  try {
   if (ancestors.length > 64) {
    directoryErrors++;
    return;
   }
   for (const ancestor of ancestors) {
    if (dir === ancestor || await dir.isSameEntry?.(ancestor)) {
     directoryErrors++;
     return;
    }
   }
   for await (const pair of dir.entries()) {
    if (options.signal?.aborted) return;
    children.push(pair);
   }
  } catch (cause) {
   const classified = classifyDirectoryError(cause);
   if (prefix === '') {
    // Root directory itself is unreachable (disconnected network share, unmounted drive, or revoked permission).
    rootInaccessible = true;
    errorKind = classified === 'denied' ? 'permission_denied' : 'drive_disconnected';
    errorMessage = (cause as { message?: string })?.message || 'Connected folder is unreachable.';
   } else {
    // Subdirectory failed to read (e.g. transient network glitch). Mark scan incomplete so nothing gets deleted.
    directoryErrors++;
    if (!errorKind) {
     errorKind = classified === 'denied' ? 'permission_denied' : 'drive_disconnected';
     errorMessage = (cause as { message?: string })?.message || `Could not read subfolder "${prefix}".`;
    }
   }
   return;
  }

  children.sort(([a], [b]) => a.localeCompare(b));

  const subdirs: Array<{ relativePath: string; handle: ReadableDirectoryHandle }> = [];
  const fileItems: Array<{ relativePath: string; handle: FileSystemFileHandle }> = [];

  for (const [name, child] of children) {
   if (options.signal?.aborted) return;
   if (shouldSkipName(name)) continue;
   const rawPath = prefix ? `${prefix}/${name}` : name;
   let relativePath: string;
   try {
    relativePath = normalizeRelativePath(rawPath);
   } catch {
    continue;
   }
   if (child.kind === 'directory') {
    subdirs.push({ relativePath, handle: child as ReadableDirectoryHandle });
   } else if (child.kind === 'file') {
    fileItems.push({ relativePath, handle: child as FileSystemFileHandle });
   }
  }

  // Process files in small concurrent batches to avoid serial SMB round-trip latency.
  for (let i = 0; i < fileItems.length; i += HASH_CONCURRENCY) {
   if (options.signal?.aborted) return;
   const remainingSlots = maxFiles - entries.length;
   if (remainingSlots <= 0) {
    truncated = true;
    return;
   }
   const batch = fileItems.slice(i, i + Math.min(HASH_CONCURRENCY, remainingSlots));
   if (i + batch.length < fileItems.length && entries.length + batch.length >= maxFiles) {
    truncated = true;
   }
   await Promise.all(
    batch.map(async ({ relativePath, handle: fileHandle }) => {
     if (options.signal?.aborted) return;
     try {
      const file = await fileHandle.getFile();
      const cached = cache.get(relativePath);
      let fingerprint: string;
      if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
       fingerprint = cached.fingerprint;
      } else {
       fingerprint = await computeFileFingerprint(file);
       cache.set(relativePath, { size: file.size, lastModified: file.lastModified, fingerprint });
      }
      const mimeType = inferMimeType(relativePath, file.type);
      handleMap.set(relativePath, fileHandle);
      entries.push({
       relativePath,
       mimeType,
       size: file.size,
       lastModified: file.lastModified,
       fingerprint,
       handle: fileHandle
      });
      options.onProgress?.({ scannedCount: entries.length, currentPath: relativePath });
     } catch (cause) {
      fileErrors++;
      const classified = classifyDirectoryError(cause);
      if (!errorKind && classified === 'denied') {
       errorKind = 'permission_denied';
       errorMessage = (cause as { message?: string })?.message || `Permission denied reading "${relativePath}".`;
      }
     }
    })
   );
   if (truncated || options.signal?.aborted) return;
  }

  for (const subdir of subdirs) {
   await walk(subdir.handle, subdir.relativePath, [...ancestors, dir]);
   if (truncated || options.signal?.aborted) return;
  }
 }

 await walk(rootHandle, '');
 entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

 const skippedErrors = directoryErrors + fileErrors;
 const complete = !rootInaccessible && !truncated && !options.signal?.aborted && directoryErrors === 0 && fileErrors === 0;

 return {
  rootLabel,
  entries,
  handleMap,
  truncated,
  skippedErrors,
  directoryErrors,
  fileErrors,
  complete,
  rootInaccessible,
  errorKind,
  errorMessage
 };
}

// Rebuild the same mapping when reopening a picked file, including collisions with literal "1_name" files.
export function pickedFilePaths(handles: FileSystemFileHandle[]) {
 const allocated = new Set<string>();
 const nextIndex = new Map<string, number>();
 const paths = new Map<string, FileSystemFileHandle>();
 for (const handle of handles.slice(0, MAX_SYNC_ENTRIES)) {
  try {
   const base = normalizeRelativePath((handle.name || 'file').replace(/[\\/]/g, '_'));
   let index = nextIndex.get(base) ?? 0;
   let path = base;
   while (allocated.has(path)) path = normalizeRelativePath(String(++index) + '_' + base);
   nextIndex.set(base, index);
   allocated.add(path);
   paths.set(path, handle);
  } catch {
   // Skip invalid names without shifting the indices of other names.
  }
 }
 return paths;
}

export async function scanFileHandles(
 fileHandles: FileSystemFileHandle[],
 label: string,
 options: {
  cache?: FingerprintCache;
  signal?: AbortSignal;
  onProgress?: (progress: ScanProgress) => void;
 } = {}
): Promise<DirectoryScanResult> {
 const cache = options.cache ?? new Map();
 const entries: LocalScannedFile[] = [];
 const handleMap = new Map<string, FileSystemFileHandle>();
 const truncated = fileHandles.length > MAX_SYNC_ENTRIES;
 let fileErrors = 0;
 let errorKind: 'drive_disconnected' | 'permission_denied' | null = null;
 let errorMessage: string | undefined;

 for (const [relativePath, fileHandle] of pickedFilePaths(fileHandles)) {
  if (options.signal?.aborted) break;
  try {
   const file = await fileHandle.getFile();
   const cached = cache.get(relativePath);
   let fingerprint: string;
   if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
    fingerprint = cached.fingerprint;
   } else {
    fingerprint = await computeFileFingerprint(file);
    cache.set(relativePath, { size: file.size, lastModified: file.lastModified, fingerprint });
   }
   const mimeType = inferMimeType(relativePath, file.type);
   handleMap.set(relativePath, fileHandle);
   entries.push({
    relativePath,
    mimeType,
    size: file.size,
    lastModified: file.lastModified,
    fingerprint,
    handle: fileHandle
   });
   options.onProgress?.({ scannedCount: entries.length, currentPath: relativePath });
  } catch (cause) {
   fileErrors++;
   const classified = classifyDirectoryError(cause);
   errorKind = classified === 'denied' ? 'permission_denied' : 'drive_disconnected';
   errorMessage = (cause as { message?: string })?.message || `Could not read "${relativePath}".`;
  }
 }

 const rootInaccessible = fileHandles.length > 0 && entries.length === 0 && fileErrors > 0;
 const complete = !truncated && !rootInaccessible && !options.signal?.aborted && fileErrors === 0;
 entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

 return {
  rootLabel: (label || 'Connected files').replace(/[\\/]/g, '_').slice(0, 120),
  entries,
  handleMap,
  truncated,
  skippedErrors: fileErrors,
  directoryErrors: 0,
  fileErrors,
  complete,
  rootInaccessible,
  errorKind,
  errorMessage
 };
}

export type FileSystemChangeRecord = {
 type: 'appeared' | 'disappeared' | 'modified' | 'moved' | 'unknown' | 'errored';
 relativePathComponents?: string[];
 relativePathMovedFrom?: string[] | null;
};

export type DirectoryWatcher = {
 active: boolean;
 mode: 'observer' | 'manual';
 stop: () => void;
};

type FileSystemObserverCtor = new (
 callback: (records: FileSystemChangeRecord[], observer: { disconnect(): void }) => void
) => {
 observe(handle: FileSystemHandle, options?: { recursive?: boolean }): Promise<void>;
 disconnect(): void;
};

export async function observeDirectory(
 rootHandle: ReadableDirectoryHandle,
 onChange: (records: FileSystemChangeRecord[]) => void,
 debounceMs = 600,
 onError?: (records: FileSystemChangeRecord[]) => void
): Promise<DirectoryWatcher> {
 if (!isFileSystemObserverSupported()) {
  return { active: false, mode: 'manual', stop() {} };
 }
 let stopped = false;
 let timer: ReturnType<typeof setTimeout> | undefined;
 let pending: FileSystemChangeRecord[] = [];
 let observer: { observe(h: FileSystemHandle, o?: { recursive?: boolean }): Promise<void>; disconnect(): void } | null = null;

 const flush = () => {
  timer = undefined;
  if (stopped || !pending.length) return;
  const batch = pending;
  pending = [];
  if (batch.some(r => r.type === 'errored')) {
   onError?.(batch);
   return;
  }
  onChange(batch);
 };

 try {
  const Observer = (window as unknown as { FileSystemObserver: FileSystemObserverCtor }).FileSystemObserver;
  observer = new Observer((records) => {
   if (stopped) return;
   pending.push(...records);
   clearTimeout(timer);
   timer = setTimeout(flush, debounceMs);
  });
  await observer.observe(rootHandle, { recursive: true });
  return {
   active: true,
   mode: 'observer',
   stop() {
    stopped = true;
    clearTimeout(timer);
    pending = [];
    try {
     observer?.disconnect();
    } catch {
     // Ignore disconnect errors on stale handles.
    }
   }
  };
 } catch {
  stopped = true;
  clearTimeout(timer);
  try { observer?.disconnect(); } catch { /* Stale handle. */ }
  return { active: false, mode: 'manual', stop() {} };
 }
}
