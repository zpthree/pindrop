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
export const HANDLES_DB_VERSION = 3;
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

export async function pickReadOnlyFiles(multiple = true): Promise<FileSystemFileHandle[]> {
 if (!isFilePickerSupported()) {
  throw new Error('Your browser does not support the File System Access file picker.');
 }
 return (window as unknown as {
  showOpenFilePicker: (options?: { id?: string; multiple?: boolean; excludeAcceptAllOption?: boolean }) => Promise<FileSystemFileHandle[]>;
 }).showOpenFilePicker({ id: 'pindrop-proof-files', multiple });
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
  request.onupgradeneeded = (event) => {
   const db = request.result;
   if (!db.objectStoreNames.contains(STORE_HANDLES)) {
    db.createObjectStore(STORE_HANDLES, { keyPath: 'key' });
   }
   if (!db.objectStoreNames.contains(STORE_MANIFESTS)) {
    db.createObjectStore(STORE_MANIFESTS, { keyPath: 'key' });
   }
   const store = db.objectStoreNames.contains(STORE_PENDING_FEEDBACK)
    ? request.transaction!.objectStore(STORE_PENDING_FEEDBACK)
    : db.createObjectStore(STORE_PENDING_FEEDBACK, { keyPath: 'id' });
   if (store.indexNames.contains('byProject')) store.deleteIndex('byProject');
   if (event.oldVersion > 0 && event.oldVersion < 3) {
    const cursorReq = store.openCursor();
    cursorReq.onsuccess = () => {
     const cursor = cursorReq.result;
     if (!cursor) return;
     const val = cursor.value as { userId?: unknown } | undefined;
     if (typeof val?.userId !== 'string' || !val.userId) cursor.delete();
     cursor.continue();
    };
   }
   if (!store.indexNames.contains('byUserProject')) {
    store.createIndex('byUserProject', ['organizationId', 'userId', 'projectId']);
   }
  };
  let blocked = false;
  request.onblocked = () => {
   blocked = true;
   reject(new Error('Close other tabs to finish updating local file storage.'));
  };
  request.onsuccess = () => {
   const db = request.result;
   db.onversionchange = () => db.close();
   if (blocked) db.close();
   else resolve(db);
  };
  request.onerror = () => reject(request.error ?? new Error('Could not open IndexedDB'));
 });
}

export async function runStoreRequest<T>(
 name: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
 const db = await openHandlesDb();
 try {
  return await new Promise<T>((resolve, reject) => {
   const tx = db.transaction(name, mode);
   const request = operation(tx.objectStore(name));
   const fail = () => reject(request.error ?? tx.error ?? new Error('Local storage transaction failed.'));
   request.onerror = tx.onerror = tx.onabort = fail;
   tx.oncomplete = () => resolve(request.result);
  });
 } finally {
  db.close();
 }
}

export async function clearLocalFileData(): Promise<void> {
 const stores = [STORE_HANDLES, STORE_MANIFESTS, STORE_PENDING_FEEDBACK];
 await Promise.all(stores.map(name =>
  runStoreRequest(name, 'readwrite', store => store.clear()).catch(() => {
   // Storage may be disabled. Still try the other stores and allow sign-out.
  })
 ));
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
  await runStoreRequest(STORE_HANDLES, 'readwrite', store => store.put(record));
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
  const record = await runStoreRequest(STORE_HANDLES, 'readonly', store => store.get(folderKey(organizationId, projectId)));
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
  await runStoreRequest(STORE_HANDLES, 'readwrite', store => store.put({
   ...existing,
   lastScannedAt: timestamp,
   lastKnownOnlineAt: timestamp
  }));
 } catch {
  // Ignore best-effort metadata update failures.
 }
}

export async function removeDirectoryHandle(organizationId: string, projectId: string): Promise<void> {
 try {
  await runStoreRequest(STORE_HANDLES, 'readwrite', store => store.delete(folderKey(organizationId, projectId)));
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
  const record: CachedManifestRecord = {
   key: folderKey(organizationId, projectId),
   organizationId,
   projectId,
   folderMeta,
   files,
   cachedAt: Date.now()
  };
  await runStoreRequest(STORE_MANIFESTS, 'readwrite', store => store.put(record));
 } catch {
  // Best-effort offline cache.
 }
}

export async function resolveFileFromDirectory(
 rootDir: ReadableDirectoryHandle,
 relativePath: string
): Promise<FileSystemFileHandle | null> {
 const parts = relativePath.split('/').filter(Boolean);
 if (!parts.length) return null;
 let dir: FileSystemDirectoryHandle = rootDir;
 for (let i = 0; i < parts.length - 1; i++) {
  dir = await dir.getDirectoryHandle(parts[i]);
 }
 return await dir.getFileHandle(parts[parts.length - 1]);
}

export async function probeConnectionAccess(record: StoredConnectionHandleRecord): Promise<DirectoryAccessProbe> {
 if (record.kind === 'folder' && record.directoryHandle) {
  return probeDirectoryAccess(record.directoryHandle);
 }
 const handles = record.fileHandles || [];
 if (!handles.length) return { ok: false, state: 'drive_disconnected', reason: 'No local file handles stored.' };
 let failure: DirectoryAccessProbe | undefined;
 for (const handle of handles) {
  const perm = await queryHandlePermission(handle);
  if (perm !== 'granted') {
   if (failure?.state !== 'denied') failure = { ok: false, state: perm === 'prompt' ? 'needs_permission' : 'denied' };
   continue;
  }
  try {
   await handle.getFile();
  } catch (cause) {
   if (classifyDirectoryError(cause) === 'denied') failure = { ok: false, state: 'denied' };
   else failure ??= { ok: false, state: 'drive_disconnected', reason: 'Selected files are currently unreachable.' };
  }
 }
 return failure ?? { ok: true, state: 'connected' };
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
  await runStoreRequest(STORE_HANDLES, 'readwrite', store => store.put(record));
 } catch {}
 return record;
}

export async function loadConnectionHandle(
 organizationId: string,
 connectionId: string
): Promise<StoredConnectionHandleRecord | null> {
 try {
  const record = await runStoreRequest(STORE_HANDLES, 'readonly', store => store.get(connectionKey(organizationId, connectionId)));
  return record ?? null;
 } catch {
  return null;
 }
}

export async function removeConnectionHandle(organizationId: string, connectionId: string): Promise<void> {
 try {
  await runStoreRequest(STORE_HANDLES, 'readwrite', store => store.delete(connectionKey(organizationId, connectionId)));
 } catch {}
}

export async function loadCachedManifest(
 organizationId: string,
 projectId: string
): Promise<CachedManifestRecord | null> {
 try {
  const record = await runStoreRequest(STORE_MANIFESTS, 'readonly', store => store.get(folderKey(organizationId, projectId)));
  return record ?? null;
 } catch {
  return null;
 }
}
