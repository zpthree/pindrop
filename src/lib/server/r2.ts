import { randomUUID } from 'node:crypto';
import {
 AbortMultipartUploadCommand,
 CompleteMultipartUploadCommand,
 CreateMultipartUploadCommand,
 DeleteObjectCommand,
 GetObjectCommand,
 HeadObjectCommand,
 PutObjectCommand,
 S3Client,
 UploadPartCommand
} from '@aws-sdk/client-s3';
import { Binary, MongoError } from 'mongodb';

// Keep the reference in the existing binary field. Projections, authorization
// and screenshot version changes then work identically for either backend.
export type R2Asset = { r2Key: string; size: number };
export type Asset = Binary | R2Asset;
let connection: { client: S3Client; bucket: string } | undefined;

export function r2() {
 if (connection) return connection;
 const endpoint = process.env.R2_ENDPOINT?.trim();
 const bucket = process.env.R2_BUCKET?.trim();
 const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
 const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
 if (!endpoint && !bucket && !accessKeyId && !secretAccessKey) return null;
 if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
  throw new Error('Set all four R2 settings or leave them all blank');
 }
 const url = new URL(endpoint);
 if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) ||
     url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
  throw new Error('R2_ENDPOINT must be an HTTPS origin without a bucket path');
 }
 const client = new S3Client({
  endpoint, region: 'auto', forcePathStyle: true, credentials: { accessKeyId, secretAccessKey },
  requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  requestHandler: { connectionTimeout: 5000, requestTimeout: 5 * 60_000, throwOnRequestTimeout: true },
  maxAttempts: 2
 });
 return connection = { client, bucket };
}

function required() {
 const storage = r2();
 if (!storage) throw new Error('R2 is required to access this asset');
 return storage;
}

export async function checkAsset(asset: R2Asset) {
 const { client, bucket } = required();
 const { ContentLength } = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: asset.r2Key }));
 if (ContentLength !== asset.size) throw new Error('Unexpected R2 object length');
}

export async function openAsset(asset: R2Asset, range?: { start: number; end: number } | null) {
 const { client, bucket } = required();
 const { Body, ContentLength, ContentRange } = await client.send(new GetObjectCommand({
  Bucket: bucket, Key: asset.r2Key, Range: range ? `bytes=${range.start}-${range.end}` : undefined
 }));
 if (!Body || ContentLength !== (range ? range.end - range.start + 1 : asset.size) ||
     (range && ContentRange !== `bytes ${range.start}-${range.end}/${asset.size}`)) {
  if (Body && 'destroy' in Body) Body.destroy();
  throw new Error('Unexpected R2 object length or range');
 }
 return Body;
}

export async function readAsset(asset: Asset) {
 if (asset instanceof Binary) return Buffer.from(asset.value());
 return Buffer.from(await (await openAsset(asset)).transformToByteArray());
}

export async function readAssetRange(asset: R2Asset, start: number, end: number) {
 return Buffer.from(await (await openAsset(asset, { start, end })).transformToByteArray());
}

export async function startMultipartAsset(prefix: string, contentType = 'application/octet-stream') {
 const { client, bucket } = required();
 const r2Key = prefix + '/' + randomUUID();
 const { UploadId } = await client.send(new CreateMultipartUploadCommand({
  Bucket: bucket,
  Key: r2Key,
  ContentType: contentType
 }));
 if (!UploadId) throw new Error('Could not start multipart R2 upload');
 return { r2Key, uploadId: UploadId };
}

export async function uploadAssetPart(r2Key: string, uploadId: string, partNumber: number, bytes: Buffer) {
 const { client, bucket } = required();
 const { ETag } = await client.send(new UploadPartCommand({
  Bucket: bucket,
  Key: r2Key,
  UploadId: uploadId,
  PartNumber: partNumber,
  Body: bytes
 }));
 if (!ETag) throw new Error('Missing ETag for R2 upload part');
 return { etag: ETag };
}

export async function completeMultipartAsset(
 r2Key: string,
 uploadId: string,
 parts: { partNumber: number; etag: string }[],
 size: number
): Promise<R2Asset> {
 const { client, bucket } = required();
 const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
 await client.send(new CompleteMultipartUploadCommand({
  Bucket: bucket,
  Key: r2Key,
  UploadId: uploadId,
  MultipartUpload: {
   Parts: ordered.map(part => ({ PartNumber: part.partNumber, ETag: part.etag }))
  }
 }));
 const asset: R2Asset = { r2Key, size };
 try {
  await checkAsset(asset);
 } catch (cause) {
  await discardAsset(asset);
  throw cause;
 }
 return asset;
}

export async function abortMultipartAsset(r2Key: string, uploadId: string) {
 try {
  const storage = r2();
  if (!storage) return;
  await storage.client.send(new AbortMultipartUploadCommand({
   Bucket: storage.bucket,
   Key: r2Key,
   UploadId: uploadId
  }));
 } catch {
  console.error('Could not abort R2 multipart upload', r2Key);
 }
}

export async function discardAsset(asset?: Asset) {
 if (!asset || asset instanceof Binary) return;
 try {
  const { client, bucket } = required();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: asset.r2Key }));
 } catch {
  // The document is already gone. A failed cleanup must not undo the write.
  console.error('Could not remove unused R2 object', asset.r2Key);
 }
}

// Publish the pointer only after the upload succeeds. Null means a competing
// update won. An ambiguous database failure may have persisted the pointer.
export async function withAsset<T>(prefix: string, type: string, bytes: Buffer, save: (asset: Asset) => Promise<T>) {
 const storage = r2();
 if (!storage) return save(new Binary(bytes));
 const asset = { r2Key: prefix + '/' + randomUUID(), size: bytes.length };
 await storage.client.send(new PutObjectCommand({
  Bucket: storage.bucket, Key: asset.r2Key, Body: bytes, ContentType: type
 }));
 try {
  const result = await save(asset);
  if (result === null) await discardAsset(asset);
  return result;
 } catch (cause) {
  if (!(cause instanceof MongoError) || cause.code === 11000) await discardAsset(asset);
  throw cause;
 }
}
