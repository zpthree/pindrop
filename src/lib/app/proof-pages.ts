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

export function normalizeProofPage(raw: string, _origin?: string) {
 const url = parsePage(raw);
 if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return raw;
 url.hash = '';
 if (url.pathname.length > 1 && url.pathname.endsWith('/') && !url.pathname.endsWith('//')) {
  url.pathname = url.pathname.slice(0, -1);
 }
 return url.href;
}

export function proofPageVariants(raw: string): string[] {
 const url = parsePage(raw);
 if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) return [raw];
 url.hash = '';
 const variants = new Set<string>([raw, url.href]);
 if (url.pathname.length > 1 && !url.pathname.endsWith('//')) {
  const withoutSlash = new URL(url.href);
  if (withoutSlash.pathname.endsWith('/')) withoutSlash.pathname = withoutSlash.pathname.slice(0, -1);
  const withSlash = new URL(withoutSlash.href);
  withSlash.pathname += '/';
  variants.add(withoutSlash.href);
  variants.add(withSlash.href);
 }
 return [...variants];
}

export function proofPageMatches(a: string, b: string): boolean {
 return normalizeProofPage(a) === normalizeProofPage(b);
}

export function proofPageLabel(raw: string, origin: string, labels?: Record<string, string>) {
 const url = parsePage(raw);
 if (!url) return raw;
 const id = uploadId(url, origin);
 if (id) return labels?.[id] || 'Uploaded file';
 return url.hostname + (url.pathname === '/' ? '' : url.pathname) + url.search;
}
