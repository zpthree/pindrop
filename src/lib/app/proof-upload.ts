import { responseData } from './api';
import type { ProofUpload } from './proof-pages';

export const proofFileTypes =
 'image/png,image/jpeg,image/gif,image/webp,application/pdf,video/mp4,video/webm,video/quicktime,.mp4,.m4v,.webm,.mov';

export type UploadProgressHandler = (loaded: number, total: number) => void;

export function parseUploadResult(raw: unknown, projectId: string): ProofUpload {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
  throw new Error('Unexpected response while uploading file.');
 }
 const data = raw as Record<string, unknown>;
 if (
  typeof data.id !== 'string' || !data.id ||
  typeof data.name !== 'string' || !data.name ||
  typeof data.page !== 'string' || !data.page
 ) {
  throw new Error('Unexpected response while uploading file.');
 }
 return {
  id: data.id,
  name: data.name,
  page: data.page,
  label: data.name,
  projectId
 };
}

function extractErrorMessage(raw: unknown, status: number): string {
 if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
  const message = (raw as Record<string, unknown>).error;
  if (typeof message === 'string' && message.trim()) return message;
 }
 return status === 413 ? 'File is too large.' : 'Could not upload file';
}

const UPLOAD_INACTIVITY_TIMEOUT_MS = 60_000;
const UPLOAD_PROCESSING_TIMEOUT_MS = 5 * 60_000;
const UPLOAD_MAX_TIMEOUT_MS = 15 * 60_000;

function uploadWithProgress(
 url: string,
 projectId: string,
 file: File,
 onProgress: UploadProgressHandler
): Promise<ProofUpload> {
 return new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest();
  let timedOut = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const clearIdle = () => {
   if (idleTimer !== undefined) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
   }
  };
  const resetIdle = (ms = UPLOAD_INACTIVITY_TIMEOUT_MS) => {
   clearIdle();
   idleTimer = setTimeout(() => {
    timedOut = true;
    xhr.abort();
   }, ms);
  };
  xhr.open('POST', url);
  xhr.timeout = UPLOAD_MAX_TIMEOUT_MS;
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.upload.onprogress = (event) => {
   resetIdle(UPLOAD_INACTIVITY_TIMEOUT_MS);
   const total = event.lengthComputable && event.total > 0 ? event.total : file.size;
   if (total > 0) onProgress(Math.min(event.loaded, total), total);
  };
  xhr.upload.onload = () => {
   resetIdle(UPLOAD_PROCESSING_TIMEOUT_MS);
  };
  xhr.onload = () => {
   clearIdle();
   let parsed: unknown = null;
   let jsonValid = false;
   if (xhr.responseText) {
    try {
     parsed = JSON.parse(xhr.responseText);
     jsonValid = true;
    } catch {}
   }
   if (xhr.status >= 200 && xhr.status < 300) {
    if (!jsonValid) {
     reject(new Error('Unexpected response while uploading file.'));
     return;
    }
    try {
     resolve(parseUploadResult(parsed, projectId));
    } catch (cause) {
     reject(cause instanceof Error ? cause : new Error('Unexpected response while uploading file.'));
    }
   } else {
    reject(new Error(extractErrorMessage(parsed, xhr.status)));
   }
  };
  xhr.onerror = () => {
   clearIdle();
   reject(new Error('Could not upload file'));
  };
  xhr.ontimeout = () => {
   clearIdle();
   reject(new Error('Upload timed out. Please try again.'));
  };
  xhr.onabort = () => {
   clearIdle();
   reject(new Error(timedOut ? 'Upload timed out. Please try again.' : 'Upload was canceled'));
  };
  resetIdle();
  xhr.send(file);
 });
}

export async function uploadProofFile(
 projectId: string,
 file: File,
 onProgress?: UploadProgressHandler
): Promise<ProofUpload> {
 if (file.size > 100 * 1024 * 1024) throw new Error(file.name + ' must be 100 MB or smaller.');
 const url = '/api/uploads?' + new URLSearchParams({ projectId, name: file.name });
 if (onProgress && typeof XMLHttpRequest !== 'undefined') {
  return uploadWithProgress(url, projectId, file, onProgress);
 }
 const response = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream' },
  body: file
 });
 const result = await responseData(response);
 if (!response.ok) throw new Error(extractErrorMessage(result, response.status));
 return parseUploadResult(result, projectId);
}
