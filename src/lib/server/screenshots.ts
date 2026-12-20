import { Binary } from 'mongodb';
import type { FileScreenshotSource } from '../file-feedback.js';
import { Problem, screenshotPinInput } from './policy.js';

function png(input: unknown) {
 if (typeof input !== 'string' || input.length > 2800000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(input)) {
  throw new Problem(400, 'PNG screenshot too large or invalid (2 MB max)');
 }
 const bytes = Buffer.from(input.split(',')[1], 'base64');
 if (bytes.length > 2 * 1024 * 1024 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) {
  throw new Problem(400, 'Invalid PNG');
 }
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

export function checkRecapture(report: Record<string, any>, capture: ReturnType<typeof screenshotInput>) {
 if (report.pdfPin || report.fileFeedback) return;
 const {viewport, screenshotPin, screenshot} = capture;
 if (!report.pin || !viewport || !screenshotPin || !screenshot) {
  throw new Problem(400, 'Capture the pinned page with the extension or widget.');
 }
 const bytes = screenshot.buffer;
 if (bytes.byteLength < 24) throw new Problem(400, 'Invalid PNG');
 const header = new DataView(bytes.buffer, bytes.byteOffset, 24);
 if (!header.getUint32(16) || !header.getUint32(20)) throw new Problem(400, 'Invalid PNG');
}
