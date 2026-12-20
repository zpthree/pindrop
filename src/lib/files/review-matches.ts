import {
 classifyDirectoryError, queryHandlePermission, runStoreRequest, STORE_HANDLES,
 type ReadableFileSystemHandle, type StoredConnectionHandleRecord
} from './handles-db.js';
import { bytesToHex, computeFileFingerprint, pickedFilePaths } from './scanner.js';

export type ReviewTarget = {
 key: string;
 digest: string;
 size: number;
 connection: string;
 path: string[];
};
export type ReviewMatch = { reviewKey: string; fingerprint: string; file: File };
export type ReviewNotice = 'disconnected' | 'drive_disconnected' | 'needs_permission';

async function reviewDigest(token: string, value: string) {
 const bytes = new TextEncoder().encode(token + ':' + value);
 return bytesToHex(await crypto.subtle.digest('SHA-256', bytes));
}

function groupBy(targets: ReviewTarget[], key: (target: ReviewTarget) => string) {
 const groups = new Map<string, ReviewTarget[]>();
 for (const target of targets) {
  const id = key(target);
  if (!groups.has(id)) groups.set(id, []);
  groups.get(id)!.push(target);
 }
 return groups;
}

async function matchFile(handle: FileSystemFileHandle, target: ReviewTarget, token: string): Promise<ReviewMatch | null> {
 const file = await handle.getFile();
 if (file.size !== target.size) return null;
 const fingerprint = await computeFileFingerprint(file);
 if (await reviewDigest(token, fingerprint) !== target.digest) return null;
 return { reviewKey: target.key, fingerprint, file };
}

export async function matchReviewConnection(
 record: StoredConnectionHandleRecord, targets: ReviewTarget[], token: string, signal: AbortSignal
) {
 const matches: ReviewMatch[] = [];
 const notices = new Map<ReviewNotice, ReadableFileSystemHandle | undefined>();

 async function visit(handle: FileSystemDirectoryHandle | FileSystemFileHandle | undefined, group: ReviewTarget[], depth: number) {
  if (signal.aborted) return;
  try {
   if (handle && await queryHandlePermission(handle) !== 'granted') {
    notices.set('needs_permission', handle);
    return;
   }
   if (handle?.kind === 'file') {
    const match = await matchFile(handle, group[0], token);
    if (match) matches.push(match);
    else notices.set('disconnected', undefined);
    return;
   }

   // Only descend into directories on the proof and never read unrelated files.
   const pending = groupBy(group, target => target.path[depth]);
   const entries = handle ? handle.entries() : pickedFilePaths(record.fileHandles ?? []);
   for await (const [name, child] of entries) {
    if (signal.aborted) return;
    const part = await reviewDigest(token, record.key + ':' + name);
    const children = pending.get(part);
    if (!children) continue;
    const expectingFile = children[0].path.length === depth + 1;
    if (expectingFile !== (child.kind === 'file')) notices.set('disconnected', undefined);
    else await visit(child, children, depth + 1);
    pending.delete(part);
    if (!pending.size) return;
   }
   if (pending.size) notices.set('disconnected', undefined);
  } catch (cause) {
   if (classifyDirectoryError(cause) === 'denied') notices.set('needs_permission', handle);
   else notices.set('drive_disconnected', undefined);
  }
 }

 await visit(record.directoryHandle, targets, 0);
 return { matches, notices };
}

// A review link can be opened while signed out. Look up only the exact
// connections on this guide, without asking for new filesystem permissions.
export async function matchStoredFiles(targets: ReviewTarget[], token: string, signal: AbortSignal) {
 const matches = new Map<string, ReviewMatch>();
 const notices = new Map<ReviewNotice, ReadableFileSystemHandle | undefined>();
 const pending = groupBy(targets, target => target.connection);
 // A failed storage read on one connection shouldn't hide the other files.
 const keys = await runStoreRequest(STORE_HANDLES, 'readonly', store => store.getAllKeys()).catch(() => []);
 for (const key of keys) {
  if (signal.aborted || !pending.size || !globalThis.crypto?.subtle) break;
  if (typeof key !== 'string' || !key.includes(':conn:')) continue;
  const id = await reviewDigest(token, key);
  const group = pending.get(id);
  if (!group) continue;
  const record = await runStoreRequest<StoredConnectionHandleRecord | undefined>(
   STORE_HANDLES, 'readonly', store => store.get(key)
  ).catch(() => undefined);
  if (!record) continue;
  const result = await matchReviewConnection(record, group, token, signal);
  for (const match of result.matches) matches.set(match.reviewKey, match);
  for (const [state, handle] of result.notices) notices.set(state, handle);
  pending.delete(id);
 }
 if (pending.size) notices.set('disconnected', undefined);
 return { matches: targets.flatMap(target => matches.get(target.key) ?? []), notices };
}
