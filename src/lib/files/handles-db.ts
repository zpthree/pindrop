import type { ProjectFileRecord } from '../file-feedback.js';

export type FsPermissionState = 'granted' | 'prompt' | 'denied';

export type DirectoryAccessProbe =
 | { ok: true; state: 'connected' }
 | { ok: false; state: 'needs_permission' | 'denied' | 'drive_disconnected'; reason?: string };

export interface ReadableFileSystemHandle extends FileSystemHandle {
 queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FsPermissionState>;
 requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FsPermissionState>;
}

export interface ReadableDirectoryHandle extends FileSystemDirectoryHandle {
 queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FsPermissionState>;
 requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<FsPermissionState>;
}

export type StoredFolderRecord = {
 key: string;
 organizationId: string;
 projectId: string;
 folderName: string;
 handle: ReadableDirectoryHandle;
 connectedAt: number;
 lastScannedAt?: number;
 lastKnownOnlineAt?: number;
};

export type StoredConnectionHandleRecord = {
 key: string;
 organizationId: string;
 connectionId: string;
 kind: 'folder' | 'files';
 label: string;
 directoryHandle?: ReadableDirectoryHandle;
 fileHandles?: FileSystemFileHandle[];
 connectedAt: number;
 lastScannedAt?: number;
 lastKnownOnlineAt?: number;
};

export type CachedManifestRecord = {
 key: string;
 organizationId: string;
 projectId: string;
 folderMeta: Record<string, any> | null;
 files: ProjectFileRecord[];
 cachedAt: number;
};

export const HANDLES_DB_NAME = 'pindrop-folder-handles';
export const HANDLES_DB_VERSION = 2;
export const STORE_HANDLES = 'projectHandles';
export const STORE_MANIFESTS = 'cachedManifests';
export const STORE_PENDING_FEEDBACK = 'pendingFeedback';

export function folderKey(organizationId: string, projectId: string): string {
 return `${organizationId}:${projectId}`;
}

export function connectionKey(organizationId: string, connectionId: string): string {
 return `${organizationId}:conn:${connectionId}`;
}

export function isFileSystemAccessSupported(): boolean {
 return typeof window !== 'undefined' && typeof (window as unknown as Record<string, unknown>).showDirectoryPicker === 'function';
}

export function isFilePickerSupported(): boolean {
 return typeof window !== 'undefined' && typeof (window as unknown as Record<string, unknown>).showOpenFilePicker === 'function';
}

export function isFileSystemObserverSupported(): boolean {
 return typeof window !== 'undefined' && typeof (window as unknown as Record<string, unknown>).FileSystemObserver === 'function';
}

export async function pickReadOnlyDirectory(): Promise<ReadableDirectoryHandle> {
 if (!isFileSystemAccessSupported()) {
  throw new Error('Your browser does not support the File System Access API.');
 }
 return (window as unknown as {
  showDirectoryPicker: (options?: { id?: string; mode?: 'read' | 'readwrite'; startIn?: string }) => Promise<ReadableDirectoryHandle>;
 }).showDirectoryPicker({ id: 'pindrop-project-folder', mode: 'read' });
}

export async function pickReadOnlyFiles(): Promise<FileSystemFileHandle[]> {
 if (!isFilePickerSupported()) {
  throw new Error('Your browser does not support the File System Access file picker.');
 }
 return (window as unknown as {
  showOpenFilePicker: (options?: { id?: string; multiple?: boolean; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle[]>;
 }).showOpenFilePicker({ id: 'pindrop-proof-files', multiple: true });
}

export async function queryHandlePermission(handle: ReadableFileSystemHandle): Promise<FsPermissionState> {
 if (typeof handle.queryPermission === 'function') {
  try {
   return await handle.queryPermission({ mode: 'read' });
  } catch {
   return 'denied';
  }
 }
 return 'granted';
}

export async function requestHandlePermission(handle: ReadableFileSystemHandle): Promise<FsPermissionState> {
 if (typeof handle.requestPermission === 'function') {
  try {
   return await handle.requestPermission({ mode: 'read' });
  } catch {
   return 'denied';
  }
 }
 return 'granted';
}

export function classifyDirectoryError(cause: unknown): 'denied' | 'drive_disconnected' {
 const name = (cause as { name?: string })?.name || '';
 if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied';
 return 'drive_disconnected';
}

// Verify both read permission and actual reachability of the underlying local or shared network directory.
// Never prompts for permission renewal here — permission renewal happens only on explicit user action.
export async function probeDirectoryAccess(handle: ReadableDirectoryHandle): Promise<DirectoryAccessProbe> {
 const perm = await queryHandlePermission(handle);
 if (perm === 'prompt') return { ok: false, state: 'needs_permission' };
 if (perm === 'denied') return { ok: false, state: 'denied' };
 try {
  const iterator = handle.entries();
  await iterator.next();
  return { ok: true, state: 'connected' };
 } catch (cause) {
  const state = classifyDirectoryError(cause);
  return {
   ok: false,
   state,
   reason: (cause as { message?: string })?.message || 'Directory is currently unreachable.'
  };
 }
}

export function openHandlesDb(): Promise<IDBDatabase> {
 return new Promise((resolve, reject) => {
  if (typeof indexedDB === 'undefined') {
   reject(new Error('IndexedDB is unavailable in this browser context.'));
   return;
  }
  const request = indexedDB.open(HANDLES_DB_NAME, HANDLES_DB_VERSION);
  request.onupgradeneeded = () => {
   const db = request.result;
   if (!db.objectStoreNames.contains(STORE_HANDLES)) {
    db.createObjectStore(STORE_HANDLES, { keyPath: 'key' });
   }
   if (!db.objectStoreNames.contains(STORE_MANIFESTS)) {
    db.createObjectStore(STORE_MANIFESTS, { keyPath: 'key' });
   }
   if (!db.objectStoreNames.contains(STORE_PENDING_FEEDBACK)) {
    const store = db.createObjectStore(STORE_PENDING_FEEDBACK, { keyPath: 'id' });
    store.createIndex('byProject', ['organizationId', 'projectId'], { unique: false });
   }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
 });
}

export async function saveDirectoryHandle(
 organizationId: string,
 projectId: string,
 handle: ReadableDirectoryHandle,
 lastScannedAt?: number
): Promise<StoredFolderRecord> {
 const now = Date.now();
 const record: StoredFolderRecord = {
  key: folderKey(organizationId, projectId),
  organizationId,
  projectId,
  folderName: handle.name || 'Connected folder',
  handle,
  connectedAt: now,
  lastKnownOnlineAt: now,
  ...(lastScannedAt ? { lastScannedAt } : {})
 };
 try {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readwrite');
   tx.objectStore(STORE_HANDLES).put(record);
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error ?? new Error('Failed to store folder handle'));
  });
  db.close();
 } catch {
  // Persisting to IndexedDB is best-effort (e.g. private browsing restrictions).
 }
 return record;
}

export async function loadDirectoryHandle(
 organizationId: string,
 projectId: string
): Promise<StoredFolderRecord | null> {
 try {
  const db = await openHandlesDb();
  const record = await new Promise<StoredFolderRecord | undefined>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readonly');
   const req = tx.objectStore(STORE_HANDLES).get(folderKey(organizationId, projectId));
   req.onsuccess = () => resolve(req.result as StoredFolderRecord | undefined);
   req.onerror = () => reject(req.error);
  });
  db.close();
  return record ?? null;
 } catch {
  return null;
 }
}

export async function touchDirectoryScanTime(
 organizationId: string,
 projectId: string,
 timestamp = Date.now()
): Promise<void> {
 const existing = await loadDirectoryHandle(organizationId, projectId);
 if (!existing) return;
 try {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readwrite');
   tx.objectStore(STORE_HANDLES).put({
    ...existing,
    lastScannedAt: timestamp,
    lastKnownOnlineAt: timestamp
   });
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error ?? new Error('Failed to update folder handle'));
  });
  db.close();
 } catch {
  // Ignore best-effort metadata update failures.
 }
}

export async function removeDirectoryHandle(organizationId: string, projectId: string): Promise<void> {
 try {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readwrite');
   tx.objectStore(STORE_HANDLES).delete(folderKey(organizationId, projectId));
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error);
  });
  db.close();
 } catch {
  // Ignore cleanup errors when IndexedDB is unavailable.
 }
}

export async function saveCachedManifest(
 organizationId: string,
 projectId: string,
 folderMeta: Record<string, any> | null,
 files: ProjectFileRecord[]
): Promise<void> {
 try {
  const db = await openHandlesDb();
  const record: CachedManifestRecord = {
   key: folderKey(organizationId, projectId),
   organizationId,
   projectId,
   folderMeta,
   files,
   cachedAt: Date.now()
  };
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_MANIFESTS, 'readwrite');
   tx.objectStore(STORE_MANIFESTS).put(record);
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error);
  });
  db.close();
 } catch {
  // Best-effort offline cache.
 }
}

export async function probeConnectionAccess(record: StoredConnectionHandleRecord): Promise<DirectoryAccessProbe> {
 if (record.kind === 'folder' && record.directoryHandle) {
  return probeDirectoryAccess(record.directoryHandle);
 }
 const handles = record.fileHandles || [];
 if (!handles.length) return { ok: false, state: 'drive_disconnected', reason: 'No local file handles stored.' };
 for (const handle of handles) {
  const perm = await queryHandlePermission(handle as ReadableFileSystemHandle);
  if (perm === 'prompt') return { ok: false, state: 'needs_permission' };
  if (perm === 'denied') return { ok: false, state: 'denied' };
 }
 try {
  await handles[0].getFile();
  return { ok: true, state: 'connected' };
 } catch (cause) {
  const state = classifyDirectoryError(cause);
  return {
   ok: false,
   state,
   reason: (cause as { message?: string })?.message || 'Selected files are currently unreachable.'
  };
 }
}

export async function requestConnectionPermission(record: StoredConnectionHandleRecord): Promise<FsPermissionState> {
 if (record.kind === 'folder' && record.directoryHandle) {
  return requestHandlePermission(record.directoryHandle);
 }
 const handles = record.fileHandles || [];
 let worst: FsPermissionState = 'granted';
 for (const handle of handles) {
  const perm = await requestHandlePermission(handle as ReadableFileSystemHandle);
  if (perm === 'denied') return 'denied';
  if (perm === 'prompt') worst = 'prompt';
 }
 return worst;
}

export async function saveConnectionHandle(
 organizationId: string,
 connectionId: string,
 input: {
  kind: 'folder' | 'files';
  label: string;
  directoryHandle?: ReadableDirectoryHandle;
  fileHandles?: FileSystemFileHandle[];
  lastScannedAt?: number;
 }
): Promise<StoredConnectionHandleRecord> {
 const now = Date.now();
 const record: StoredConnectionHandleRecord = {
  key: connectionKey(organizationId, connectionId),
  organizationId,
  connectionId,
  kind: input.kind,
  label: input.label,
  ...(input.directoryHandle ? { directoryHandle: input.directoryHandle } : {}),
  ...(input.fileHandles ? { fileHandles: input.fileHandles } : {}),
  connectedAt: now,
  lastKnownOnlineAt: now,
  ...(input.lastScannedAt ? { lastScannedAt: input.lastScannedAt } : {})
 };
 try {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readwrite');
   tx.objectStore(STORE_HANDLES).put(record);
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error ?? new Error('Failed to store connection handle'));
  });
  db.close();
 } catch {}
 return record;
}

export async function loadConnectionHandle(
 organizationId: string,
 connectionId: string
): Promise<StoredConnectionHandleRecord | null> {
 try {
  const db = await openHandlesDb();
  const record = await new Promise<StoredConnectionHandleRecord | undefined>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readonly');
   const req = tx.objectStore(STORE_HANDLES).get(connectionKey(organizationId, connectionId));
   req.onsuccess = () => resolve(req.result as StoredConnectionHandleRecord | undefined);
   req.onerror = () => reject(req.error);
  });
  db.close();
  return record ?? null;
 } catch {
  return null;
 }
}

export async function removeConnectionHandle(organizationId: string, connectionId: string): Promise<void> {
 try {
  const db = await openHandlesDb();
  await new Promise<void>((resolve, reject) => {
   const tx = db.transaction(STORE_HANDLES, 'readwrite');
   tx.objectStore(STORE_HANDLES).delete(connectionKey(organizationId, connectionId));
   tx.oncomplete = () => resolve();
   tx.onerror = () => reject(tx.error);
  });
  db.close();
 } catch {}
}

export async function loadCachedManifest(
 organizationId: string,
 projectId: string
): Promise<CachedManifestRecord | null> {
 try {
  const db = await openHandlesDb();
  const record = await new Promise<CachedManifestRecord | undefined>((resolve, reject) => {
   const tx = db.transaction(STORE_MANIFESTS, 'readonly');
   const req = tx.objectStore(STORE_MANIFESTS).get(folderKey(organizationId, projectId));
   req.onsuccess = () => resolve(req.result as CachedManifestRecord | undefined);
   req.onerror = () => reject(req.error);
  });
  db.close();
  return record ?? null;
 } catch {
  return null;
 }
}
