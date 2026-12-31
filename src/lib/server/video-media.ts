import { Problem } from './policy.js';

export type VideoMedia = {
 type: 'video/mp4' | 'video/webm' | 'video/quicktime';
};

const NON_VIDEO_ISOBMFF_BRANDS = new Set([
 'avif', 'avis', 'heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'miaf',
 'jxl ', 'jp2 ', 'jpx ', 'crx ', 'M4A ', 'M4B ', 'M4P ', 'mp4a', 'f4a ', 'f4b '
]);

const MP4_VIDEO_BRANDS = new Set([
 'isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42',
 'avc1', 'hvc1', 'hev1', 'av01', 'M4V ', 'M4VH', 'M4VP',
 'f4v ', 'dash', 'msdh', 'msix', '3gp4', '3gp5', '3gp6', '3g2a'
]);

const MAX_FTYP_BYTES = 4096;
const MAX_EBML_HEADER_BYTES = 16 * 1024;
const MAX_PARSE_BUDGET = 32768;

type ParseBudget = { remaining: number };

function consumeBudget(budget: ParseBudget) {
 if (--budget.remaining < 0) throw new Problem(400, 'Could not read video file.');
}

function clz8(byte: number): number {
 let count = 0;
 for (let bit = 0x80; bit > 0 && (byte & bit) === 0; bit >>= 1) count++;
 return count;
}

function readEbmlVint(bytes: Buffer, offset: number, limit: number, keepMarker: boolean) {
 if (offset >= limit) return null;
 const first = bytes[offset];
 if (first === 0) return null;
 const length = clz8(first) + 1;
 const maxLength = keepMarker ? 4 : 8;
 if (length > maxLength || offset + length > limit) return null;
 const masked = keepMarker ? first : first & ((1 << (8 - length)) - 1);
 let value = masked;
 let allOnes = !keepMarker && masked === ((1 << (8 - length)) - 1);
 for (let i = 1; i < length; i++) {
  const b = bytes[offset + i];
  if (b !== 0xff) allOnes = false;
  value = value * 256 + b;
 }
 if (!keepMarker && allOnes) return { value: 0, next: offset + length, unknown: true };
 if (!Number.isSafeInteger(value)) return null;
 return { value, next: offset + length, unknown: false };
}

function readEbmlUint(bytes: Buffer, start: number, end: number): number | null {
 const len = end - start;
 if (len < 1 || len > 6 || end > bytes.length) return null;
 let value = 0;
 for (let i = start; i < end; i++) {
  value = value * 256 + bytes[i];
 }
 return value;
}

function webmTracksHasVideo(bytes: Buffer, start: number, end: number, budget: ParseBudget): boolean {
 let pos = start;
 let foundVideo = false;
 while (pos < end) {
  consumeBudget(budget);
  const id = readEbmlVint(bytes, pos, end, true);
  if (!id) throw new Problem(400, 'Could not read video file.');
  const size = readEbmlVint(bytes, id.next, end, false);
  if (!size || size.unknown || size.next + size.value > end) {
   throw new Problem(400, 'Could not read video file.');
  }
  const childEnd = size.next + size.value;
  if (id.value === 0xae /* TrackEntry */) {
   let tPos = size.next;
   while (tPos < childEnd) {
    consumeBudget(budget);
    const tId = readEbmlVint(bytes, tPos, childEnd, true);
    if (!tId) throw new Problem(400, 'Could not read video file.');
    const tSize = readEbmlVint(bytes, tId.next, childEnd, false);
    if (!tSize || tSize.unknown || tSize.next + tSize.value > childEnd) {
     throw new Problem(400, 'Could not read video file.');
    }
    if (tId.value === 0x83 /* TrackType */) {
     const trackType = readEbmlUint(bytes, tSize.next, tSize.next + tSize.value);
     if (trackType === null) throw new Problem(400, 'Could not read video file.');
     if (trackType === 1) foundVideo = true;
    }
    tPos = tSize.next + tSize.value;
   }
  }
  pos = childEnd;
 }
 return foundVideo;
}

function isValidWebmBlockPayload(bytes: Buffer, start: number, end: number): boolean {
 const track = readEbmlVint(bytes, start, end, false);
 // TrackNumber VINT (>= 1), 2-byte signed timecode, 1-byte flags, and >= 1 byte frame payload.
 return Boolean(track && !track.unknown && track.value >= 1 && track.next + 3 < end);
}

function webmBlockGroupHasValidBlock(bytes: Buffer, start: number, end: number, budget: ParseBudget): boolean {
 let pos = start;
 let hasBlock = false;
 while (pos < end) {
  consumeBudget(budget);
  const id = readEbmlVint(bytes, pos, end, true);
  if (!id) throw new Problem(400, 'Could not read video file.');
  const size = readEbmlVint(bytes, id.next, end, false);
  if (!size || size.unknown || size.next + size.value > end) {
   throw new Problem(400, 'Could not read video file.');
  }
  const childEnd = size.next + size.value;
  if (id.value === 0xa1 /* Block */) {
   if (!isValidWebmBlockPayload(bytes, size.next, childEnd)) {
    throw new Problem(400, 'Could not read video file.');
   }
   hasBlock = true;
  }
  pos = childEnd;
 }
 return hasBlock;
}

function webmClusterHasMedia(bytes: Buffer, start: number, end: number, unknownSize: boolean, budget: ParseBudget): boolean {
 let pos = start;
 let hasBlock = false;
 while (pos < end) {
  consumeBudget(budget);
  const id = readEbmlVint(bytes, pos, end, true);
  if (!id) throw new Problem(400, 'Could not read video file.');
  // In an unknown-size Cluster, a top-level Segment child ID terminates the Cluster.
  if (unknownSize && (
   id.value === 0x1f43b675 || id.value === 0x1654ae6b || id.value === 0x1549a966 ||
   id.value === 0x1c53bb6b || id.value === 0x114d9b74 || id.value === 0x1254c367 || id.value === 0x1941a469
  )) {
   break;
  }
  const size = readEbmlVint(bytes, id.next, end, false);
  if (!size || size.unknown || size.next + size.value > end) {
   throw new Problem(400, 'Could not read video file.');
  }
  const childEnd = size.next + size.value;
  if (id.value === 0xa3 /* SimpleBlock */) {
   if (!isValidWebmBlockPayload(bytes, size.next, childEnd)) {
    throw new Problem(400, 'Could not read video file.');
   }
   hasBlock = true;
  } else if (id.value === 0xa0 /* BlockGroup */) {
   if (!webmBlockGroupHasValidBlock(bytes, size.next, childEnd, budget)) {
    throw new Problem(400, 'Could not read video file.');
   }
   hasBlock = true;
  } else if (id.value === 0xe7 /* Timestamp */) {
   if (readEbmlUint(bytes, size.next, childEnd) === null) throw new Problem(400, 'Could not read video file.');
  }
  pos = childEnd;
 }
 return hasBlock;
}

function readWebm(bytes: Buffer): VideoMedia | null {
 if (bytes.length < 4 || bytes[0] !== 0x1a || bytes[1] !== 0x45 || bytes[2] !== 0xdf || bytes[3] !== 0xa3) {
  return null;
 }
 const budget: ParseBudget = { remaining: MAX_PARSE_BUDGET };
 const headerSize = readEbmlVint(bytes, 4, bytes.length, false);
 if (!headerSize || headerSize.unknown || headerSize.value <= 0 || headerSize.value > MAX_EBML_HEADER_BYTES) {
  throw new Problem(400, 'Could not read video file.');
 }
 const headerEnd = headerSize.next + headerSize.value;
 if (headerEnd > bytes.length) throw new Problem(400, 'Could not read video file.');

 let pos = headerSize.next;
 let docType: string | null = null;
 while (pos < headerEnd) {
  consumeBudget(budget);
  const id = readEbmlVint(bytes, pos, headerEnd, true);
  if (!id) throw new Problem(400, 'Could not read video file.');
  const size = readEbmlVint(bytes, id.next, headerEnd, false);
  if (!size || size.unknown || size.next + size.value > headerEnd) {
   throw new Problem(400, 'Could not read video file.');
  }
  if (id.value === 0x4282) {
   docType = bytes.subarray(size.next, size.next + size.value).toString('latin1').replace(/\x00+$/, '');
  }
  pos = size.next + size.value;
 }

 if (docType !== 'webm') return null;

 // Find the WebM Segment element (0x18538067), allowing optional Void padding.
 let segPos = headerEnd;
 let segDataStart = -1;
 let segEnd = -1;
 let segUnknown = false;
 for (let skips = 0; skips < 16 && segPos < bytes.length; skips++) {
  consumeBudget(budget);
  const elemId = readEbmlVint(bytes, segPos, bytes.length, true);
  if (!elemId) break;
  const elemSize = readEbmlVint(bytes, elemId.next, bytes.length, false);
  if (!elemSize) break;
  if (elemId.value === 0x18538067) {
   if (elemSize.unknown) {
    if (elemSize.next >= bytes.length) throw new Problem(400, 'Could not read video file.');
    segDataStart = elemSize.next;
    segEnd = bytes.length;
    segUnknown = true;
   } else {
    if (elemSize.value <= 0 || elemSize.next + elemSize.value > bytes.length) {
     throw new Problem(400, 'Could not read video file.');
    }
    segDataStart = elemSize.next;
    segEnd = elemSize.next + elemSize.value;
   }
   break;
  }
  if (elemId.value === 0xec && !elemSize.unknown && elemSize.next + elemSize.value <= bytes.length) {
   segPos = elemSize.next + elemSize.value;
   continue;
  }
  break;
 }
 if (segDataStart < 0 || segEnd <= segDataStart) {
  throw new Problem(400, 'Could not read video file.');
 }

 // Reject trailing garbage after a declared known-size Segment (only Void padding allowed).
 if (!segUnknown) {
  let tail = segEnd;
  while (tail < bytes.length) {
   consumeBudget(budget);
   const tailId = readEbmlVint(bytes, tail, bytes.length, true);
   if (!tailId || tailId.value !== 0xec) throw new Problem(400, 'Could not read video file.');
   const tailSize = readEbmlVint(bytes, tailId.next, bytes.length, false);
   if (!tailSize || tailSize.unknown || tailSize.next + tailSize.value > bytes.length) {
    throw new Problem(400, 'Could not read video file.');
   }
   tail = tailSize.next + tailSize.value;
  }
 }

 let cur = segDataStart;
 let hasVideoTrack = false;
 let hasCluster = false;
 while (cur < segEnd) {
  consumeBudget(budget);
  const id = readEbmlVint(bytes, cur, segEnd, true);
  if (!id) throw new Problem(400, 'Could not read video file.');
  const size = readEbmlVint(bytes, id.next, segEnd, false);
  if (!size) throw new Problem(400, 'Could not read video file.');
  if (id.value === 0x1654ae6b /* Tracks */) {
   if (size.unknown || size.next + size.value > segEnd) {
    throw new Problem(400, 'Could not read video file.');
   }
   if (webmTracksHasVideo(bytes, size.next, size.next + size.value, budget)) {
    hasVideoTrack = true;
   }
   cur = size.next + size.value;
  } else if (id.value === 0x1f43b675 /* Cluster */) {
   const clusterEnd = size.unknown ? segEnd : size.next + size.value;
   if ((!size.unknown && (size.value <= 0 || clusterEnd > segEnd)) || (size.unknown && size.next >= segEnd)) {
    throw new Problem(400, 'Could not read video file.');
   }
   if (!webmClusterHasMedia(bytes, size.next, clusterEnd, size.unknown, budget)) {
    throw new Problem(400, 'Could not read video file.');
   }
   hasCluster = true;
   if (size.unknown) {
    // Unknown-size Cluster runs to EOF; valid only if Tracks was already parsed.
    if (hasVideoTrack) return { type: 'video/webm' };
    throw new Problem(400, 'Could not read video file.');
   }
   cur = clusterEnd;
  } else {
   if (size.unknown || size.next + size.value > segEnd) {
    throw new Problem(400, 'Could not read video file.');
   }
   cur = size.next + size.value;
  }
 }

 if (hasVideoTrack && hasCluster && cur === segEnd) return { type: 'video/webm' };
 throw new Problem(400, 'Could not read video file.');
}

function isPrintableFourCC(bytes: Buffer, offset: number): boolean {
 for (let i = 0; i < 4; i++) {
  const b = bytes[offset + i];
  if (b < 0x20 || b > 0x7e) return false;
 }
 return true;
}

function readIsoBox(bytes: Buffer, offset: number, limit: number) {
 if (offset + 8 > limit || !isPrintableFourCC(bytes, offset + 4)) return null;
 const size32 = bytes.readUInt32BE(offset);
 const type = bytes.subarray(offset + 4, offset + 8).toString('latin1');
 if (size32 === 0) {
  return { type, headerSize: 8, boxEnd: limit };
 }
 if (size32 === 1) {
  if (offset + 16 > limit) return null;
  const size64 = bytes.readBigUInt64BE(offset + 8);
  const remaining = BigInt(limit - offset);
  if (size64 < 16n || size64 > remaining) return null;
  return { type, headerSize: 16, boxEnd: offset + Number(size64) };
 }
 if (size32 < 8 || offset + size32 > limit) return null;
 return { type, headerSize: 8, boxEnd: offset + size32 };
}

function mdiaHasVideoHandler(bytes: Buffer, start: number, end: number, budget: ParseBudget): boolean {
 let offset = start;
 let found = false;
 while (offset < end) {
  consumeBudget(budget);
  const box = readIsoBox(bytes, offset, end);
  if (!box) throw new Problem(400, 'Could not read video file.');
  if (box.type === 'hdlr') {
   const payloadStart = offset + box.headerSize;
   if (box.boxEnd - payloadStart >= 12 && bytes.subarray(payloadStart + 8, payloadStart + 12).toString('latin1') === 'vide') {
    found = true;
   }
  }
  offset = box.boxEnd;
 }
 return found;
}

function trakHasVideoHandler(bytes: Buffer, start: number, end: number, budget: ParseBudget): boolean {
 let offset = start;
 let found = false;
 while (offset < end) {
  consumeBudget(budget);
  const box = readIsoBox(bytes, offset, end);
  if (!box) throw new Problem(400, 'Could not read video file.');
  if (box.type === 'mdia' && mdiaHasVideoHandler(bytes, offset + box.headerSize, box.boxEnd, budget)) {
   found = true;
  }
  offset = box.boxEnd;
 }
 return found;
}

function moovHasVideoTrack(bytes: Buffer, start: number, end: number, budget: ParseBudget): boolean {
 let offset = start;
 let found = false;
 while (offset < end) {
  consumeBudget(budget);
  const box = readIsoBox(bytes, offset, end);
  if (!box) throw new Problem(400, 'Could not read video file.');
  if (box.type === 'trak' && trakHasVideoHandler(bytes, offset + box.headerSize, box.boxEnd, budget)) {
   found = true;
  }
  offset = box.boxEnd;
 }
 return found;
}

function readIsoBmffVideo(bytes: Buffer): VideoMedia | null {
 if (bytes.length < 12 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') return null;
 const budget: ParseBudget = { remaining: MAX_PARSE_BUDGET };
 consumeBudget(budget);
 const ftyp = readIsoBox(bytes, 0, bytes.length);
 if (!ftyp || ftyp.boxEnd > MAX_FTYP_BYTES) throw new Problem(400, 'Could not read video file.');
 const payloadLen = ftyp.boxEnd - ftyp.headerSize;
 if (payloadLen < 8 || (payloadLen - 8) % 4 !== 0) {
  throw new Problem(400, 'Could not read video file.');
 }

 const majorBrand = bytes.subarray(ftyp.headerSize, ftyp.headerSize + 4).toString('latin1');
 if (NON_VIDEO_ISOBMFF_BRANDS.has(majorBrand)) return null;

 let hasMp4Brand = MP4_VIDEO_BRANDS.has(majorBrand);
 let hasQtBrand = majorBrand === 'qt  ';
 for (let pos = ftyp.headerSize + 8; pos < ftyp.boxEnd; pos += 4) {
  const brand = bytes.subarray(pos, pos + 4).toString('latin1');
  if (brand === 'qt  ') hasQtBrand = true;
  else if (MP4_VIDEO_BRANDS.has(brand)) hasMp4Brand = true;
 }

 let type: VideoMedia['type'] | null = null;
 if (majorBrand === 'qt  ') {
  type = 'video/quicktime';
 } else if (hasMp4Brand) {
  type = 'video/mp4';
 } else if (hasQtBrand) {
  type = 'video/quicktime';
 } else {
  return null;
 }

 let offset = ftyp.boxEnd;
 let hasMoov = false;
 let hasVideoTrack = false;
 let hasMdat = false;
 while (offset < bytes.length) {
  consumeBudget(budget);
  const box = readIsoBox(bytes, offset, bytes.length);
  if (!box) throw new Problem(400, 'Could not read video file.');
  const payloadStart = offset + box.headerSize;
  const boxPayload = box.boxEnd - payloadStart;
  if (box.type === 'moov' && boxPayload > 0) {
   hasMoov = true;
   if (moovHasVideoTrack(bytes, payloadStart, box.boxEnd, budget)) hasVideoTrack = true;
  } else if (box.type === 'mdat' && boxPayload > 0) {
   hasMdat = true;
  }
  offset = box.boxEnd;
 }

 if (!hasMoov || !hasVideoTrack || !hasMdat || offset !== bytes.length) {
  throw new Problem(400, 'Could not read video file.');
 }
 return { type };
}

// Return null for non-video formats so callers can check other allowed types.
// A recognized video container with invalid framing or no video track must fail closed.
export function readVideoMedia(bytes: Buffer): VideoMedia | null {
 const webm = readWebm(bytes);
 if (webm) return webm;
 return readIsoBmffVideo(bytes);
}
