export type ProofUpload = {
 id: string;
 name: string;
 label: string;
 page: string;
 projectId: string;
};

function parsePage(raw: string) {
 try {
  return new URL(raw);
 } catch {
  return null;
 }
}

function uploadId(url: URL | null, origin: string) {
 if (!url || url.origin !== origin) return null;
 return /^\/files\/([a-f0-9]{24})\/?$/.exec(url.pathname)?.[1] ?? null;
}

export function proofUploadId(raw: string, origin: string) {
 return uploadId(parsePage(raw), origin);
}

export function normalizeProofPage(raw: string, origin: string) {
 if (!raw.endsWith('/')) return raw;
 const url = parsePage(raw);
 return url && !url.search && !url.hash && uploadId(url, origin) ? raw.slice(0, -1) : raw;
}

export function proofPageLabel(raw: string, origin: string, labels?: Record<string, string>) {
 const url = parsePage(raw);
 if (!url) return raw;
 const id = uploadId(url, origin);
 if (id) return labels?.[id] || 'Uploaded file';
 return url.hostname + (url.pathname === '/' ? '' : url.pathname) + url.search;
}
