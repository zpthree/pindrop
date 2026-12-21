import { Binary } from 'mongodb';
import type { FileScreenshotSource } from '../file-feedback.js';
import { Problem, screenshotPinInput } from './policy.js';

export function normalizePngInput(input: string) {
 const trimmed = input.trim();
 if (/^data:/i.test(trimmed)) {
  const match = /^data:image\/png;base64,([\s\S]+)$/i.exec(trimmed);
  if (!match) throw new Problem(400, 'PNG screenshot too large or invalid (2 MB max)');
  return 'data:image/png;base64,' + match[1].replace(/\s+/g, '');
 }
 return 'data:image/png;base64,' + trimmed.replace(/\s+/g, '');
}

function assertPngDimensions(bytes: Uint8Array) {
 if (bytes.byteLength < 33) throw new Problem(400, 'Invalid PNG');
 const header = new DataView(bytes.buffer, bytes.byteOffset, 33);
 if (header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452 /* IHDR */) {
  throw new Problem(400, 'Invalid PNG');
 }
 const width = header.getUint32(16);
 const height = header.getUint32(20);
 if (!width || width > 20000 || !height || height > 20000 || width * height > 64_000_000) {
  throw new Problem(400, 'Invalid PNG');
 }
}

function png(input: unknown) {
 if (typeof input !== 'string' || input.length > 2800000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(input)) {
  throw new Problem(400, 'PNG screenshot too large or invalid (2 MB max)');
 }
 const payload = input.slice('data:image/png;base64,'.length);
 if (payload.length % 4 !== 0) throw new Problem(400, 'Invalid PNG');
 const bytes = Buffer.from(payload, 'base64');
 if (bytes.length > 2 * 1024 * 1024 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
  throw new Problem(400, 'Invalid PNG');
 }
 assertPngDimensions(bytes);
 return new Binary(bytes);
}

function viewportInput({width, height, scrollX, scrollY}: Record<string, number>) {
 if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 20000 || height > 20000) {
  throw new Problem(400, 'Invalid viewport');
 }
 if (scrollX === undefined && scrollY === undefined) return {width, height};
 if (!Number.isFinite(scrollX) || !Number.isFinite(scrollY)) throw new Problem(400, 'Invalid scroll position');
 return {width, height, scrollX, scrollY};
}

// A PDF pin identifies a page in the original document. Only the initial
// screenshot is guaranteed to be that page.
export function screenshotInput(input: Record<string, any>, initialPdfPin?: unknown) {
 const screenshot = input.screenshot ? png(input.screenshot) : undefined;
 if (initialPdfPin && !screenshot) throw new Problem(400, 'PDF pins require a screenshot');
 if (input.screenshotPin !== undefined && !screenshot) throw new Problem(400, 'A screenshot is required for its pin position');
 const pin = input.screenshotPin !== undefined ? screenshotPinInput(input.screenshotPin) : undefined;
 return {
  screenshot,
  hasScreenshot: !!screenshot,
  ...(initialPdfPin || pin ? {screenshotPin: initialPdfPin ? screenshotPinInput(initialPdfPin) : pin} : {}),
  ...(input.viewport ? {viewport: viewportInput(input.viewport)} : {})
 };
}

export function currentScreenshot(report: Record<string, any>) {
 // Screenshots saved at report creation predate versioning.
 return {
  version: report.screenshotVersion ?? 1,
  authorId: report.screenshotAuthorId ?? report.reporterId,
  createdAt: report.screenshotCreatedAt ?? report.createdAt,
  ...(report.screenshotSource ? {screenshotSource: report.screenshotSource as FileScreenshotSource} : {}),
  screenshotPin: report.screenshotPin ?? null,
  viewport: report.viewport ?? null
 };
}

export function checkRecapture(report: Record<string, any>, capture: ReturnType<typeof screenshotInput>, source?: 'extension' | 'widget' | 'files' | 'mcp') {
 if (report.pdfPin || report.fileFeedback || source === 'mcp') return;
 const {viewport, screenshotPin, screenshot} = capture;
 if (!report.pin || !viewport || !screenshotPin || !screenshot) {
  throw new Problem(400, 'Capture the pinned page with the extension or widget.');
 }
}
