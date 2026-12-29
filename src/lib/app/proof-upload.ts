import { responseData } from './api';
import type { ProofUpload } from './proof-pages';

export const proofFileTypes = 'image/png,image/jpeg,image/gif,image/webp,application/pdf';

export async function uploadProofFile(projectId: string, file: File): Promise<ProofUpload> {
 if (file.size > 100 * 1024 * 1024) throw new Error(file.name + ' must be 100 MB or smaller.');
 const response = await fetch('/api/uploads?' + new URLSearchParams({ projectId, name: file.name }), {
  method: 'POST',
  headers: { 'Content-Type': 'application/octet-stream' },
  body: file
 });
 const result = await responseData(response);
 if (!response.ok) throw new Error(result.error || 'Could not upload file');
 return { ...result, label: result.name, projectId };
}
