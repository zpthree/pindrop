import { feedbackFileId } from './threads.ts';

export type TimelinePinItem = {
	id: string;
	number: string | number;
	title: string;
	timestamp: number;
	status?: string;
	report: Record<string, any>;
};

export type PositionedTimelinePin = TimelinePinItem & {
	percent: number;
	row: number;
	xPx: number;
};

export type TimelineLayoutResult = {
	pins: PositionedTimelinePin[];
	rowCount: number;
};

export const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2] as const;

export function nextPlaybackRate(current: number): number {
	const index = PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - current) < 0.01);
	if (index === -1) return 1;
	return PLAYBACK_RATES[(index + 1) % PLAYBACK_RATES.length];
}

export function clampSeekTime(timestamp: number, duration?: number): number | null {
	if (!Number.isFinite(timestamp) || timestamp < 0) return null;
	if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0) {
		return Math.min(duration, Math.max(0, timestamp));
	}
	return timestamp;
}

export function timestampToPercent(timestamp: number, duration: number): number | null {
	if (!Number.isFinite(timestamp) || timestamp < 0 || !Number.isFinite(duration) || duration <= 0) {
		return null;
	}
	return Math.max(0, Math.min(100, (timestamp / duration) * 100));
}

export function shouldSeekMediaOnSelect(
	mediaKind: string,
	options: { fromList: boolean; seekTimeline?: boolean }
): boolean {
	if (mediaKind === 'video') return Boolean(options.seekTimeline);
	if (mediaKind === 'audio') return Boolean(options.fromList);
	return false;
}

function comparePins(a: TimelinePinItem, b: TimelinePinItem): number {
	if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
	const aNum = typeof a.number === 'number' ? a.number : Number.POSITIVE_INFINITY;
	const bNum = typeof b.number === 'number' ? b.number : Number.POSITIVE_INFINITY;
	if (aNum !== bNum) return aNum - bNum;
	return a.id.localeCompare(b.id);
}

export function selectVideoTimelinePins(
	reports: Record<string, any>[],
	currentFileId: string,
	options?: { commentsVisible?: boolean }
): TimelinePinItem[] {
	if (options?.commentsVisible === false) return [];
	const items: TimelinePinItem[] = [];
	for (const report of reports) {
		if (!report || !report._id) continue;
		if (feedbackFileId(report, currentFileId) !== currentFileId) continue;
		const ts = report.fileFeedback?.pin?.timestamp;
		if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) continue;
		items.push({
			id: String(report._id),
			number: report.feedbackNumber ?? '–',
			title: String(report.title || 'Untitled issue'),
			timestamp: ts,
			status: typeof report.status === 'string' ? report.status : undefined,
			report
		});
	}
	return items.sort(comparePins);
}

export function layoutTimelinePins(
	pins: TimelinePinItem[],
	duration: number,
	railWidth: number,
	options?: { minSpacingPx?: number }
): TimelineLayoutResult {
	if (!pins.length || !Number.isFinite(duration) || duration <= 0) {
		return { pins: [], rowCount: 0 };
	}
	const effectiveWidth = Number.isFinite(railWidth) && railWidth > 0 ? railWidth : 480;
	const minSpacingPx = options?.minSpacingPx ?? (effectiveWidth < 360 ? 24 : 27);
	const sorted = [...pins].sort(comparePins);
	const slots: number[] = [];
	const positioned: PositionedTimelinePin[] = [];

	for (const pin of sorted) {
		const percent = timestampToPercent(pin.timestamp, duration);
		if (percent === null) continue;
		const xPx = (percent / 100) * effectiveWidth;
		let row = 0;
		// Cap the visible rail in the player, never the number of distinct targets.
		while (slots[row] !== undefined && xPx - slots[row] < minSpacingPx) row++;
		slots[row] = xPx;
		positioned.push({ ...pin, percent, row, xPx });
	}

	return {
		pins: positioned,
		rowCount: slots.length
	};
}

export function clampTooltipLeft(
	anchorX: number,
	tooltipWidth: number,
	containerWidth: number,
	padding = 0
): number {
	if (!Number.isFinite(anchorX) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
		return padding;
	}
	const width = Number.isFinite(tooltipWidth) && tooltipWidth > 0 ? tooltipWidth : 0;
	const maxLeft = Math.max(padding, containerWidth - width - padding);
	return Math.min(maxLeft, Math.max(padding, anchorX - width / 2));
}
