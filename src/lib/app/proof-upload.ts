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

export function parseUploadSession(raw: unknown): { id: string; partSize: number; partCount: number } {
 if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
  throw new Error('Unexpected response while starting upload.');
 }
 const data = raw as Record<string, unknown>;
 if (
  typeof data.id !== 'string' || !data.id ||
  typeof data.partSize !== 'number' || !Number.isSafeInteger(data.partSize) || data.partSize <= 0 ||
  typeof data.partCount !== 'number' || !Number.isSafeInteger(data.partCount) || data.partCount <= 0
 ) {
  throw new Error('Unexpected response while starting upload.');
 }
 return { id: data.id, partSize: data.partSize, partCount: data.partCount };
}

function extractErrorMessage(raw: unknown, status: number): string {
 if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
  const message = (raw as Record<string, unknown>).error;
  if (typeof message === 'string' && message.trim()) return message;
 }
 return status === 413 ? 'File is too large.' : 'Could not upload file';
}

const CHUNKED_UPLOAD_THRESHOLD = 4 * 1024 * 1024;
const UPLOAD_INACTIVITY_TIMEOUT_MS = 60_000;
const UPLOAD_PROCESSING_TIMEOUT_MS = 5 * 60_000;
const UPLOAD_MAX_TIMEOUT_MS = 15 * 60_000;
const PART_MAX_RETRIES = 2;

class UploadTransferError extends Error {
 readonly retryable: boolean;
 readonly status?: number;
 constructor(message: string, retryable: boolean, status?: number) {
  super(message);
  this.retryable = retryable;
  this.status = status;
 }
}

function isRetryableStatus(status: number): boolean {
 return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function sendBinaryXhr(
 method: 'POST' | 'PUT',
 url: string,
 body: Blob,
 onProgress?: UploadProgressHandler
): Promise<unknown> {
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
  xhr.open(method, url);
  xhr.timeout = UPLOAD_MAX_TIMEOUT_MS;
  xhr.setRequestHeader('Content-Type', 'application/octet-stream');
  xhr.upload.onprogress = (event) => {
   resetIdle(UPLOAD_INACTIVITY_TIMEOUT_MS);
   if (onProgress) {
    const total = event.lengthComputable && event.total > 0 ? event.total : body.size;
    if (total > 0) onProgress(Math.min(event.loaded, total), total);
   }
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
     reject(new UploadTransferError('Unexpected response while uploading file.', false, xhr.status));
     return;
    }
    resolve(parsed);
   } else {
    reject(new UploadTransferError(extractErrorMessage(parsed, xhr.status), isRetryableStatus(xhr.status), xhr.status));
   }
  };
  xhr.onerror = () => {
   clearIdle();
   reject(new UploadTransferError('Could not upload file', true));
  };
  xhr.ontimeout = () => {
   clearIdle();
   reject(new UploadTransferError('Upload timed out. Please try again.', true));
  };
  xhr.onabort = () => {
   clearIdle();
   reject(new UploadTransferError(timedOut ? 'Upload timed out. Please try again.' : 'Upload was canceled', timedOut));
  };
  resetIdle();
  xhr.send(body);
 });
}

async function sendBinaryPart(
 url: string,
 chunk: Blob,
 onProgress?: UploadProgressHandler
): Promise<void> {
 if (typeof XMLHttpRequest !== 'undefined') {
  await sendBinaryXhr('PUT', url, chunk, onProgress);
  return;
 }
 const response = await fetch(url, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/octet-stream' },
  body: chunk
 });
 const result = await responseData(response);
 if (!response.ok) {
  throw new UploadTransferError(extractErrorMessage(result, response.status), isRetryableStatus(response.status), response.status);
 }
 onProgress?.(chunk.size, chunk.size);
}

async function uploadChunkedFile(
 projectId: string,
 file: File,
 onProgress?: UploadProgressHandler
): Promise<ProofUpload> {
 const startRes = await fetch('/api/uploads/sessions', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ projectId, name: file.name, size: file.size })
 });
 const startBody = await responseData(startRes);
 if (!startRes.ok) throw new Error(extractErrorMessage(startBody, startRes.status));
 const session = parseUploadSession(startBody);
 const encodedId = encodeURIComponent(session.id);

 try {
  for (let partNumber = 1; partNumber <= session.partCount; partNumber++) {
   const start = (partNumber - 1) * session.partSize;
   const end = Math.min(file.size, start + session.partSize);
   const chunk = file.slice(start, end);
   const partUrl = `/api/uploads/sessions/${encodedId}/parts/${partNumber}`;
   let attempt = 0;
   while (true) {
    try {
     await sendBinaryPart(partUrl, chunk, onProgress ? (loaded) => {
      onProgress(Math.min(start + loaded, file.size), file.size);
     } : undefined);
     break;
    } catch (cause) {
     const retryable = cause instanceof UploadTransferError && cause.retryable;
     if (!retryable || attempt >= PART_MAX_RETRIES) throw cause;
     attempt++;
     await new Promise((resolve) => setTimeout(resolve, attempt * 750));
    }
   }
   onProgress?.(end, file.size);
  }

  const completeRes = await fetch(`/api/uploads/sessions/${encodedId}/complete`, {
   method: 'POST',
   headers: { 'Content-Type': 'application/json' },
   body: '{}'
  });
  const completeBody = await responseData(completeRes);
  if (!completeRes.ok) throw new Error(extractErrorMessage(completeBody, completeRes.status));
  return parseUploadResult(completeBody, projectId);
 } catch (cause) {
  void fetch(`/api/uploads/sessions/${encodedId}`, { method: 'DELETE' }).catch(() => {});
  throw cause;
 }
}

export async function uploadProofFile(
 projectId: string,
 file: File,
 onProgress?: UploadProgressHandler
): Promise<ProofUpload> {
 if (file.size > 100 * 1024 * 1024) throw new Error(file.name + ' must be 100 MB or smaller.');
 if (file.size > CHUNKED_UPLOAD_THRESHOLD) {
  return uploadChunkedFile(projectId, file, onProgress);
 }
 const url = '/api/uploads?' + new URLSearchParams({ projectId, name: file.name });
 if (onProgress && typeof XMLHttpRequest !== 'undefined') {
  const parsed = await sendBinaryXhr('POST', url, file, onProgress);
  return parseUploadResult(parsed, projectId);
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
