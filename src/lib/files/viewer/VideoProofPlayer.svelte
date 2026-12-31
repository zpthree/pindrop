<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { formatTimestamp } from '#lib/file-feedback.ts';
	import {
		clampSeekTime,
		clampTooltipLeft,
		layoutTimelinePins,
		nextPlaybackRate,
		timestampToPercent,
		type PositionedTimelinePin,
		type TimelinePinItem
	} from './video-timeline.ts';

	export let src: string;
	export let mediaKey: string;
	export let title: string;
	export let videoEl: HTMLVideoElement | null = null;
	export let pins: TimelinePinItem[] = [];
	export let selectedId = '';
	export let hoveredId = '';
	export let draftTimestamp: number | null = null;
	export let pinsDisabled = false;
	export let canAddNote = false;
	export let addNoteLabel = 'Add note';
	export let addNoteDisabled = false;
	export let onSelectPin: (report: Record<string, any>) => void;
	export let onHoverPin: (id: string) => void = () => {};
	export let onCaptureTimestamp: () => void = () => {};
	export let onMetadataLoaded: (video: HTMLVideoElement) => void = () => {};
	export let onUserPlaybackInteraction: () => void = () => {};
	export let onError: (message: string) => void = () => {};

	const PIN_BASE_BOTTOM = 21;
	const PIN_ROW_PITCH = 28;
	const VISIBLE_ROWS = 5;
	const STEM_BASE_HEIGHT = 13;

	let playerEl: HTMLDivElement | null = null;
	let railEl: HTMLDivElement | null = null;
	let markersEl: HTMLDivElement | null = null;
	let tooltipEl: HTMLDivElement | null = null;

	let currentTime = 0;
	let scrubTime = 0;
	let scrubbing = false;
	let duration = 0;
	let bufferedEnd = 0;
	let isPlaying = false;
	let isBuffering = false;
	let isLoadingMedia = true;
	let volume = 1;
	let muted = false;
	let playbackRate = 1;
	let isFullscreen = false;
	let fullscreenSupported = false;

	let railWidth = 480;
	let previewPinId = '';
	let tooltipLeft = 0;
	let rafId = 0;
	let lastMediaKey = mediaKey;
	let mounted = false;

	$: if (mediaKey !== lastMediaKey) {
		lastMediaKey = mediaKey;
		resetPlaybackState();
	}

	$: hasDuration = Number.isFinite(duration) && duration > 0;
	$: displayTime = scrubbing ? scrubTime : currentTime;
	$: playheadPercent = hasDuration ? (timestampToPercent(displayTime, duration) ?? 0) : 0;
	$: bufferedPercent = hasDuration ? (timestampToPercent(bufferedEnd, duration) ?? 0) : 0;
	$: positioned = layoutTimelinePins(pins, duration, railWidth);
	$: draftPercent =
		hasDuration && typeof draftTimestamp === 'number'
			? timestampToPercent(draftTimestamp, duration)
			: null;
	$: draftRow = draftPercent === null ? 0 : positioned.pins.reduce(
		(row, pin) => Math.abs(pin.percent - draftPercent!) * railWidth / 100 < 28 ? Math.max(row, pin.row + 1) : row,
		0
	);
	$: effectiveRows = Math.max(positioned.rowCount, draftPercent !== null ? draftRow + 1 : 0);
	$: fullHeight = effectiveRows > 0 ? 50 + (effectiveRows - 1) * PIN_ROW_PITCH : 24;
	$: railHeight = Math.min(fullHeight, 50 + (VISIBLE_ROWS - 1) * PIN_ROW_PITCH);
	$: if (markersEl && fullHeight > railHeight) {
		const row = draftPercent !== null ? draftRow : positioned.pins.find((pin) => pin.id === selectedId)?.row;
		if (row !== undefined) void revealRow(markersEl, row);
	}
	$: previewPin = previewPinId
		? (positioned.pins.find((pin) => pin.id === previewPinId) ?? null)
		: null;
	$: if (previewPin && mounted) {
		void positionTooltip(previewPin, railWidth);
	}
	$: effectiveMuted = muted || volume === 0;

	export function syncCurrentTime(seconds: number) {
		const clamped = clampSeekTime(seconds, hasDuration ? duration : undefined);
		if (clamped !== null) {
			currentTime = clamped;
			if (!scrubbing) scrubTime = clamped;
		}
		if (videoEl) {
			isPlaying = !videoEl.paused && !videoEl.ended;
			if (!isPlaying) stopPlayheadLoop();
		}
	}

	function resetPlaybackState() {
		stopPlayheadLoop();
		currentTime = 0;
		scrubTime = 0;
		scrubbing = false;
		duration = 0;
		bufferedEnd = 0;
		isPlaying = false;
		isBuffering = false;
		isLoadingMedia = true;
		previewPinId = '';
	}

	function stopPlayheadLoop() {
		if (rafId) {
			cancelAnimationFrame(rafId);
			rafId = 0;
		}
	}

	function startPlayheadLoop() {
		if (typeof requestAnimationFrame === 'undefined' || rafId) return;
		const step = () => {
			rafId = 0;
			if (!videoEl || videoEl.paused || videoEl.ended) {
				isPlaying = false;
				return;
			}
			if (!scrubbing && Number.isFinite(videoEl.currentTime)) {
				currentTime = videoEl.currentTime;
			}
			rafId = requestAnimationFrame(step);
		};
		rafId = requestAnimationFrame(step);
	}

	function syncDuration(video: HTMLVideoElement) {
		if (Number.isFinite(video.duration) && video.duration > 0) {
			duration = video.duration;
		} else {
			duration = 0;
		}
	}

	function syncBuffered(video: HTMLVideoElement) {
		try {
			if (video.buffered && video.buffered.length > 0) {
				bufferedEnd = video.buffered.end(video.buffered.length - 1);
			} else {
				bufferedEnd = 0;
			}
		} catch {
			bufferedEnd = 0;
		}
	}

	function handleLoadedMetadata(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		isLoadingMedia = false;
		syncDuration(video);
		currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
		volume = Number.isFinite(video.volume) ? video.volume : 1;
		muted = video.muted;
		playbackRate = video.playbackRate || 1;
		syncBuffered(video);
		onMetadataLoaded(video);
	}

	function handleDurationChange(event: Event) {
		syncDuration(event.currentTarget as HTMLVideoElement);
	}

	function handleCanPlay(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		isLoadingMedia = false;
		isBuffering = false;
		syncDuration(video);
		syncBuffered(video);
	}

	function handlePlay() {
		isPlaying = true;
		isBuffering = false;
		onUserPlaybackInteraction();
		startPlayheadLoop();
	}

	function handlePlaying() {
		isPlaying = true;
		isBuffering = false;
		isLoadingMedia = false;
		startPlayheadLoop();
	}

	function handlePause() {
		isPlaying = false;
		isBuffering = false;
		stopPlayheadLoop();
		if (videoEl && Number.isFinite(videoEl.currentTime)) {
			currentTime = videoEl.currentTime;
		}
	}

	function handleEnded() {
		isPlaying = false;
		isBuffering = false;
		stopPlayheadLoop();
		if (videoEl && Number.isFinite(videoEl.currentTime)) {
			currentTime = videoEl.currentTime;
		}
	}

	function handleWaiting() {
		if (isPlaying) isBuffering = true;
	}

	function handleTimeUpdate(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		if (!scrubbing && Number.isFinite(video.currentTime)) {
			currentTime = video.currentTime;
		}
		syncBuffered(video);
	}

	function handleSeeking() {
		if (videoEl && !scrubbing && Number.isFinite(videoEl.currentTime)) {
			currentTime = videoEl.currentTime;
		}
	}

	function handleSeeked(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		isBuffering = false;
		if (Number.isFinite(video.currentTime)) {
			currentTime = video.currentTime;
			if (!scrubbing) scrubTime = video.currentTime;
		}
	}

	function handleProgress(event: Event) {
		syncBuffered(event.currentTarget as HTMLVideoElement);
	}

	function handleVolumeChange(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		volume = Number.isFinite(video.volume) ? video.volume : 1;
		muted = video.muted;
	}

	function handleRateChange(event: Event) {
		const video = event.currentTarget as HTMLVideoElement;
		playbackRate = video.playbackRate || 1;
	}

	function handleMediaError() {
		isLoadingMedia = false;
		isBuffering = false;
		isPlaying = false;
		stopPlayheadLoop();
		onError('Could not load this video.');
	}

	async function togglePlay() {
		if (!videoEl) return;
		onUserPlaybackInteraction();
		if (videoEl.paused || videoEl.ended) {
			if (videoEl.ended && hasDuration) {
				videoEl.currentTime = 0;
				currentTime = 0;
			}
			try {
				await videoEl.play();
			} catch {
				isPlaying = !videoEl.paused;
			}
		} else {
			videoEl.pause();
		}
	}

	function seekByUser(targetSeconds: number) {
		if (!videoEl || !hasDuration) return;
		onUserPlaybackInteraction();
		const clamped = clampSeekTime(targetSeconds, duration);
		if (clamped === null) return;
		scrubTime = clamped;
		currentTime = clamped;
		videoEl.currentTime = clamped;
	}

	function handleScrubInput(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const next = Number.parseFloat(input.value);
		if (!Number.isFinite(next)) return;
		seekByUser(next);
	}

	function handleScrubCommit(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const next = Number.parseFloat(input.value);
		scrubbing = false;
		if (Number.isFinite(next)) seekByUser(next);
	}

	function handleScrubberKeydown(event: KeyboardEvent) {
		if (!hasDuration) return;
		const step = event.shiftKey ? 1 : 5;
		if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
			event.preventDefault();
			seekByUser(displayTime - step);
		} else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
			event.preventDefault();
			seekByUser(displayTime + step);
		} else if (event.key === 'PageDown') {
			event.preventDefault();
			seekByUser(displayTime - 15);
		} else if (event.key === 'PageUp') {
			event.preventDefault();
			seekByUser(displayTime + 15);
		} else if (event.key === 'Home') {
			event.preventDefault();
			seekByUser(0);
		} else if (event.key === 'End') {
			event.preventDefault();
			seekByUser(duration);
		}
	}

	function toggleMute() {
		if (!videoEl) return;
		if (videoEl.muted || videoEl.volume === 0) {
			videoEl.muted = false;
			if (videoEl.volume === 0) videoEl.volume = 0.7;
		} else {
			videoEl.muted = true;
		}
	}

	function handleVolumeInput(event: Event) {
		if (!videoEl) return;
		const next = Number.parseFloat((event.currentTarget as HTMLInputElement).value);
		if (!Number.isFinite(next)) return;
		const clamped = Math.max(0, Math.min(1, next));
		videoEl.volume = clamped;
		videoEl.muted = clamped === 0;
	}

	function cyclePlaybackRate() {
		if (!videoEl) return;
		const next = nextPlaybackRate(playbackRate);
		videoEl.playbackRate = next;
		playbackRate = next;
	}

	function syncFullscreenState() {
		if (typeof document === 'undefined') return;
		const active =
			document.fullscreenElement ??
			(document as Document & { webkitFullscreenElement?: Element | null })
				.webkitFullscreenElement ??
			null;
		isFullscreen = Boolean(active && (active === playerEl || active === videoEl));
	}

	async function toggleFullscreen() {
		if (typeof document === 'undefined') return;
		try {
			const active =
				document.fullscreenElement ??
				(document as Document & { webkitFullscreenElement?: Element | null })
					.webkitFullscreenElement ??
				null;
			if (active) {
				if (document.exitFullscreen) {
					await document.exitFullscreen();
				} else {
					await (
						document as Document & { webkitExitFullscreen?: () => Promise<void> | void }
					).webkitExitFullscreen?.();
				}
				return;
			}
			const webkitPlayer = playerEl as (HTMLElement & { webkitRequestFullscreen?: () => void }) | null;
			const webkitVideo = videoEl as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
			if (playerEl?.requestFullscreen) {
				await playerEl.requestFullscreen();
			} else if (typeof webkitPlayer?.webkitRequestFullscreen === 'function') {
				webkitPlayer.webkitRequestFullscreen();
			} else if (videoEl?.requestFullscreen) {
				await videoEl.requestFullscreen();
			} else if (typeof webkitVideo?.webkitEnterFullscreen === 'function') {
				webkitVideo.webkitEnterFullscreen();
			}
		} catch {
			syncFullscreenState();
		}
	}

	function handlePlayerKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable]')) return;

		const key = event.key;
		if (key === ' ' && !target?.closest('button, a')) {
			event.preventDefault();
			void togglePlay();
		} else if (key === 'k' || key === 'K') {
			event.preventDefault();
			void togglePlay();
		} else if (key === 'm' || key === 'M') {
			event.preventDefault();
			toggleMute();
		} else if ((key === 'f' || key === 'F') && fullscreenSupported) {
			event.preventDefault();
			void toggleFullscreen();
		} else if (key === 'ArrowLeft' && hasDuration) {
			event.preventDefault();
			seekByUser(displayTime - 5);
		} else if (key === 'ArrowRight' && hasDuration) {
			event.preventDefault();
			seekByUser(displayTime + 5);
		}
	}

	function openPreview(pin: PositionedTimelinePin) {
		previewPinId = pin.id;
		onHoverPin(pin.id);
		void positionTooltip(pin, railWidth);
	}

	function closePreview(id: string) {
		if (previewPinId === id) previewPinId = '';
		onHoverPin('');
	}

	async function positionTooltip(pin: PositionedTimelinePin, containerWidth: number) {
		await tick();
		if (!tooltipEl || previewPinId !== pin.id) return;
		tooltipLeft = clampTooltipLeft(pin.xPx, tooltipEl.offsetWidth, containerWidth, 0);
	}

	async function revealRow(markers: HTMLDivElement, row: number) {
		await tick();
		// The scroll area starts at the scrubber and grows upward.
		const bottom = PIN_BASE_BOTTOM - 11 + row * PIN_ROW_PITCH;
		const top = bottom + PIN_ROW_PITCH;
		const offset = -markers.scrollTop;
		if (bottom < offset) markers.scrollTop = -bottom;
		else if (top > offset + markers.clientHeight) markers.scrollTop = markers.clientHeight - top;
	}

	function measureRail() {
		if (railEl && railEl.clientWidth > 0) {
			railWidth = railEl.clientWidth;
		}
	}

	onMount(() => {
		mounted = true;
		measureRail();
		if (videoEl && videoEl.readyState >= 1) {
			isLoadingMedia = false;
			syncDuration(videoEl);
			currentTime = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
			volume = Number.isFinite(videoEl.volume) ? videoEl.volume : 1;
			muted = videoEl.muted;
			playbackRate = videoEl.playbackRate || 1;
			syncBuffered(videoEl);
			onMetadataLoaded(videoEl);
		}
		fullscreenSupported = Boolean(
			typeof document !== 'undefined' &&
				(document.fullscreenEnabled ||
					(document as Document & { webkitFullscreenEnabled?: boolean }).webkitFullscreenEnabled ||
					typeof (videoEl as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)
						?.webkitEnterFullscreen === 'function')
		);
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measureRail) : null;
		if (railEl && ro) ro.observe(railEl);
		document.addEventListener('fullscreenchange', syncFullscreenState);
		document.addEventListener('webkitfullscreenchange', syncFullscreenState);
		return () => {
			ro?.disconnect();
			document.removeEventListener('fullscreenchange', syncFullscreenState);
			document.removeEventListener('webkitfullscreenchange', syncFullscreenState);
		};
	});

	onDestroy(() => {
		stopPlayheadLoop();
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
	class="video-player"
	class:fullscreen={isFullscreen}
	bind:this={playerEl}
	onkeydown={handlePlayerKeydown}
>
	<div class="video-stage">
		{#key mediaKey}
			<!-- svelte-ignore a11y_media_has_caption -->
			<video
				bind:this={videoEl}
				{src}
				aria-label={title}
				preload="metadata"
				playsinline
				onclick={() => void togglePlay()}
				ondblclick={() => {
					if (fullscreenSupported) void toggleFullscreen();
				}}
				onloadedmetadata={handleLoadedMetadata}
				ondurationchange={handleDurationChange}
				oncanplay={handleCanPlay}
				onplay={handlePlay}
				onplaying={handlePlaying}
				onpause={handlePause}
				onended={handleEnded}
				onwaiting={handleWaiting}
				ontimeupdate={handleTimeUpdate}
				onseeking={handleSeeking}
				onseeked={handleSeeked}
				onprogress={handleProgress}
				onvolumechange={handleVolumeChange}
				onratechange={handleRateChange}
				onerror={handleMediaError}
			></video>
		{/key}

		{#if isLoadingMedia || isBuffering}
			<div class="video-loading-pill" role="status" aria-live="polite">
				<span class="spinner" aria-hidden="true"></span>
				<span>{isLoadingMedia ? 'Loading video…' : 'Buffering…'}</span>
			</div>
		{/if}
	</div>

	<div class="video-controls">
		<div
			class="timeline-rail"
			bind:this={railEl}
			style:--now={`${playheadPercent}%`}
			style:--buffered={`${bufferedPercent}%`}
			style:height={`${railHeight}px`}
		>
			{#if previewPin}
				<div
					class="pin-tooltip"
					role="tooltip"
					bind:this={tooltipEl}
					style:left={`${tooltipLeft}px`}
					style:bottom={`${railHeight + 6}px`}
				>
					<span class="tip-time">{formatTimestamp(previewPin.timestamp)}</span>
					<span class="tip-title">{previewPin.title}</span>
					{#if previewPin.status === 'resolved'}
						<span class="tip-status">Resolved</span>
					{/if}
				</div>
			{/if}

			{#if hasDuration && (positioned.pins.length > 0 || draftPercent !== null)}
				<div class="pin-markers" class:scrollable={fullHeight > railHeight} bind:this={markersEl}
					role="group" aria-label="Timestamp feedback pins">
					<div class="pin-rows" style:height={`${fullHeight}px`}>
						{#each positioned.pins as pin (pin.id)}
							{@const isSelected = selectedId === pin.id}
							{@const isLit = hoveredId === pin.id || previewPin?.id === pin.id}
							{@const pinBottom = PIN_BASE_BOTTOM + pin.row * PIN_ROW_PITCH}
							{@const stemHeight = STEM_BASE_HEIGHT + pin.row * PIN_ROW_PITCH}
							<button
								type="button"
								class="timeline-pin"
								class:selected={isSelected}
								class:lit={isLit}
								class:resolved={pin.status === 'resolved'}
								data-report-id={pin.id}
								data-pin-row={pin.row}
								disabled={pinsDisabled}
								aria-pressed={isSelected}
								aria-label={`Issue ${pin.number} at ${formatTimestamp(pin.timestamp)} — ${pin.title}`}
								style:left={`${pin.percent}%`}
								style:bottom={`${pinBottom}px`}
								onclick={(event) => {
									event.stopPropagation();
									onSelectPin(pin.report);
								}}
								onmouseenter={() => openPreview(pin)}
								onmouseleave={() => closePreview(pin.id)}
								onfocus={() => openPreview(pin)}
								onblur={() => closePreview(pin.id)}
								onkeydown={(event) => {
									if (event.key === 'Escape' && previewPinId === pin.id) {
										event.stopPropagation();
										closePreview(pin.id);
									}
								}}
							>
								<span class="timeline-pin-badge">{pin.number}</span>
							</button>
							<span class="pin-stem" aria-hidden="true" style:left={`${pin.percent}%`} style:height={`${stemHeight}px`}></span>
						{/each}

						{#if draftPercent !== null}
							<span
								class="timeline-pin draft-pin"
								aria-hidden="true"
								style:left={`${draftPercent}%`}
								style:bottom={`${PIN_BASE_BOTTOM + draftRow * PIN_ROW_PITCH}px`}
							>
								<span class="timeline-pin-badge">+</span>
							</span>
							<span class="pin-stem" aria-hidden="true" style:left={`${draftPercent}%`} style:height={`${STEM_BASE_HEIGHT + draftRow * PIN_ROW_PITCH}px`}></span>
						{/if}
					</div>
				</div>
			{/if}

			<input
				type="range"
				class="scrubber-input"
				min="0"
				max={hasDuration ? duration : 0}
				step="0.05"
				value={displayTime}
				disabled={!hasDuration}
				aria-label="Playback position"
				aria-valuemin={0}
				aria-valuemax={hasDuration ? Math.round(duration * 10) / 10 : 0}
				aria-valuenow={Math.round(displayTime * 10) / 10}
				aria-valuetext={hasDuration
					? `${formatTimestamp(displayTime)} of ${formatTimestamp(duration)}`
					: formatTimestamp(displayTime)}
				onpointerdown={() => {
					scrubbing = true;
				}}
				onpointerup={() => {
					scrubbing = false;
				}}
				onpointercancel={() => {
					scrubbing = false;
				}}
				onblur={() => {
					scrubbing = false;
				}}
				oninput={handleScrubInput}
				onchange={handleScrubCommit}
				onkeydown={handleScrubberKeydown}
			/>

			<div class="scrubber-bar" aria-hidden="true">
				<div class="scrubber-buffered"></div>
				<div class="scrubber-fill"></div>
				<div class="scrubber-thumb"></div>
			</div>
		</div>

		<div class="transport">
			<button
				type="button"
				class="ctl play-ctl"
				aria-label={isPlaying ? 'Pause' : 'Play'}
				title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
				onclick={() => void togglePlay()}
			>
				{#if isPlaying}
					<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
						<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
						<rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none" />
					</svg>
				{:else}
					<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
						<path
							fill="currentColor"
							stroke="none"
							d="M6 4.2q0-1.5 1.6-.6l12.5 7.4q1.2.8 0 1.6L7.6 20q-1.6.9-1.6-.6z"
						/>
					</svg>
				{/if}
			</button>

			<span class="time-readout">
				<span class="time-now">{formatTimestamp(displayTime)}</span>
				<span class="time-duration"> / {hasDuration ? formatTimestamp(duration) : '--:--'}</span>
			</span>

			<div class="volume-group">
				<button
					type="button"
					class="ctl mute-ctl"
					aria-label={effectiveMuted ? 'Unmute' : 'Mute'}
					aria-pressed={effectiveMuted}
					title={effectiveMuted ? 'Unmute (M)' : 'Mute (M)'}
					onclick={toggleMute}
				>
					{#if effectiveMuted}
						<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
							<path d="M11 5 6 9H2v6h4l5 4V5Z" />
							<path d="m22 9-6 6M16 9l6 6" />
						</svg>
					{:else if volume < 0.5}
						<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
							<path d="M11 5 6 9H2v6h4l5 4V5Z" />
							<path d="M15.5 8.5a5 5 0 0 1 0 7" />
						</svg>
					{:else}
						<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
							<path d="M11 5 6 9H2v6h4l5 4V5Z" />
							<path d="M15.5 8.5a5 5 0 0 1 0 7M18.8 5.8a9 9 0 0 1 0 12.4" />
						</svg>
					{/if}
				</button>
				<input
					type="range"
					class="volume-slider"
					min="0"
					max="1"
					step="0.05"
					value={effectiveMuted ? 0 : volume}
					aria-label="Volume"
					aria-valuetext={`${Math.round((effectiveMuted ? 0 : volume) * 100)}%`}
					style:--vol={`${Math.round((effectiveMuted ? 0 : volume) * 100)}%`}
					oninput={handleVolumeInput}
				/>
			</div>

			<div class="transport-spacer"></div>

			<button
				type="button"
				class="ctl speed-ctl"
				aria-label={`Playback speed ${playbackRate}x`}
				title="Playback speed"
				onclick={cyclePlaybackRate}
			>
				{playbackRate}×
			</button>

			{#if fullscreenSupported}
				<button
					type="button"
					class="ctl fullscreen-ctl"
					aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
					aria-pressed={isFullscreen}
					title={isFullscreen ? 'Exit fullscreen (F)' : 'Fullscreen (F)'}
					onclick={() => void toggleFullscreen()}
				>
					{#if isFullscreen}
						<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
							<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m8 0v-3a2 2 0 0 1 2-2h3" />
						</svg>
					{:else}
						<svg class="vico" viewBox="0 0 24 24" aria-hidden="true">
							<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3m8 0h3a2 2 0 0 0 2-2v-3" />
						</svg>
					{/if}
				</button>
			{/if}

			{#if canAddNote}
				<button
					type="button"
					class="timeline-cta"
					disabled={addNoteDisabled}
					onclick={onCaptureTimestamp}
				>
					<svg class="cta-ico" viewBox="0 0 24 24" aria-hidden="true">
						<path d="M12 5v14M5 12h14" />
					</svg>
					<span>{addNoteLabel}</span>
				</button>
			{/if}
		</div>
	</div>
</div>

<style>
	.video-player {
		position: relative;
		width: min(920px, 100%);
		margin: auto;
		background: var(--fn-surface);
		border: 1px solid var(--fn-border);
		border-radius: 10px;
		box-shadow:
			0 4px 16px light-dark(#3820200f, #00000048),
			0 1px 3px light-dark(#3820200a, #00000033);
		isolation: isolate;
		color: var(--fn-ink);
		display: flex;
		flex-direction: column;
	}

	.video-player.fullscreen {
		width: 100%;
		height: 100%;
		max-width: none;
		border: 0;
		border-radius: 0;
		box-shadow: none;
		background: var(--fn-surface);
	}

	.video-stage {
		position: relative;
		width: 100%;
		background: #090809;
		border-radius: 9px 9px 0 0;
		overflow: hidden;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.video-player.fullscreen .video-stage {
		flex: 1;
		min-height: 0;
		border-radius: 0;
	}

	.video-stage video {
		display: block;
		width: 100%;
		max-height: 64dvh;
		background: #000;
		cursor: pointer;
	}

	.video-player.fullscreen .video-stage video {
		height: 100%;
		max-height: none;
		object-fit: contain;
	}

	.video-loading-pill {
		position: absolute;
		bottom: 12px;
		left: 12px;
		display: inline-flex;
		align-items: center;
		gap: 7px;
		padding: 5px 10px;
		border-radius: 999px;
		background: rgba(24, 21, 22, 0.84);
		color: #fff;
		font-size: 12px;
		font-weight: 500;
		pointer-events: none;
	}

	.spinner {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		border: 2px solid rgba(255, 255, 255, 0.3);
		border-top-color: #fff;
		animation: spin 0.75s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	.video-controls {
		padding: 12px 16px 11px;
		position: relative;
		background: var(--fn-surface);
		border-top: 1px solid var(--fn-border);
		border-radius: 0 0 9px 9px;
	}

	.video-player.fullscreen .video-controls {
		border-radius: 0;
	}

	.timeline-rail {
		position: relative;
		margin: 0 8px;
		--now: 0%;
		--buffered: 0%;
	}

	.pin-markers {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	.pin-rows {
		position: relative;
		flex: none;
	}

	.pin-markers.scrollable {
		inset: -3px -18px 11px;
		padding: 0 18px;
		display: flex;
		flex-direction: column-reverse;
		overflow-y: auto;
		overscroll-behavior: contain;
		scrollbar-width: thin;
		pointer-events: auto;
	}

	.scrollable .pin-rows {
		margin-bottom: -11px;
	}

	.timeline-pin {
		position: absolute;
		transform: translateX(-50%);
		height: 28px;
		min-width: 28px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--fn-accent-ink);
		display: inline-grid;
		place-items: center;
		cursor: pointer;
		pointer-events: auto;
		z-index: 3;
		filter: none;
	}

	.timeline-pin:hover {
		filter: none;
		z-index: 6;
	}

	.timeline-pin:focus-visible {
		outline: 2px solid var(--fn-focus);
		outline-offset: 1px;
		border-radius: 999px;
		z-index: 6;
	}

	.timeline-pin:disabled {
		cursor: default;
		opacity: 0.65;
	}

	.pin-stem {
		position: absolute;
		bottom: 12px;
		width: 1.5px;
		transform: translateX(-50%);
		background: color-mix(in srgb, var(--fn-accent) 44%, var(--fn-border));
		pointer-events: none;
		transition: background-color 0.14s ease;
	}

	.timeline-pin-badge {
		position: relative;
		z-index: 1;
		display: inline-grid;
		place-items: center;
		min-width: 22px;
		height: 22px;
		padding: 0 5px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--fn-accent) 12%, var(--fn-surface));
		border: 1px solid color-mix(in srgb, var(--fn-accent) 32%, var(--fn-border));
		color: var(--fn-accent-ink);
		font: 600 11.5px/1 var(--fn-font-heading, var(--fn-font-body, system-ui));
		font-variant-numeric: tabular-nums;
		transition:
			background-color 0.14s ease,
			color 0.14s ease,
			border-color 0.14s ease,
			transform 0.14s ease,
			box-shadow 0.14s ease;
	}

	.timeline-pin.resolved .timeline-pin-badge {
		opacity: 0.78;
	}

	.timeline-pin.selected,
	.timeline-pin.lit {
		z-index: 5;
	}

	.timeline-pin.selected .timeline-pin-badge,
	.timeline-pin.lit .timeline-pin-badge,
	.timeline-pin:hover:not(:disabled) .timeline-pin-badge,
	.timeline-pin:focus-visible .timeline-pin-badge {
		background: var(--fn-accent);
		color: var(--fn-accent-contrast, #fff);
		border-color: transparent;
		opacity: 1;
	}

	.timeline-pin.selected + .pin-stem,
	.timeline-pin.lit + .pin-stem,
	.timeline-pin:hover:not(:disabled) + .pin-stem,
	.timeline-pin:focus-visible + .pin-stem {
		background: var(--fn-accent);
	}

	.timeline-pin.selected .timeline-pin-badge {
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--fn-accent) 24%, transparent);
	}

	.timeline-pin:hover:not(:disabled) .timeline-pin-badge,
	.timeline-pin.lit .timeline-pin-badge {
		transform: scale(1.08);
	}

	.timeline-pin.draft-pin {
		pointer-events: none;
		z-index: 4;
	}

	.timeline-pin.draft-pin .timeline-pin-badge {
		background: var(--fn-surface);
		color: var(--fn-accent);
		border: 1.5px dashed var(--fn-accent);
	}

	.pin-tooltip {
		position: absolute;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		max-width: min(280px, 100%);
		padding: 6px 9px;
		border-radius: 6px;
		background: #211f20;
		color: #fff;
		box-shadow: 0 3px 12px rgba(0, 0, 0, 0.28);
		font-size: 11.5px;
		line-height: 1.3;
		white-space: nowrap;
		pointer-events: none;
		z-index: 9;
	}

	.tip-time {
		color: #ffacad;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		flex: none;
	}

	.tip-title {
		overflow: hidden;
		text-overflow: ellipsis;
		min-width: 0;
	}

	.tip-status {
		flex: none;
		font-size: 10.5px;
		color: #8ce0b3;
		font-weight: 550;
	}

	.scrubber-input {
		position: absolute;
		left: -6px;
		bottom: 0;
		width: calc(100% + 12px);
		height: 22px;
		margin: 0;
		padding: 0;
		border: 0;
		background: transparent;
		opacity: 0.001;
		cursor: pointer;
		touch-action: pan-y;
		z-index: 2;
		font-size: 14px !important;
	}

	.scrubber-input:disabled {
		cursor: default;
	}

	.scrubber-input:focus-visible ~ .scrubber-bar {
		outline: 2px solid var(--fn-focus);
		outline-offset: 4px;
	}

	.scrubber-bar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 9px;
		height: 4px;
		border-radius: 999px;
		background: color-mix(in srgb, var(--fn-ink) 16%, var(--fn-surface));
		pointer-events: none;
	}

	.scrubber-buffered {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--buffered);
		border-radius: inherit;
		background: color-mix(in srgb, var(--fn-ink) 14%, transparent);
	}

	.scrubber-fill {
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--now);
		border-radius: inherit;
		background: var(--fn-accent);
	}

	.scrubber-thumb {
		position: absolute;
		left: var(--now);
		top: 50%;
		width: 12px;
		height: 12px;
		transform: translate(-50%, -50%);
		border-radius: 50%;
		background: var(--fn-accent);
		border: 2px solid var(--fn-surface);
		box-shadow: 0 1px 4px rgba(0, 0, 0, 0.34);
		transition: transform 0.12s ease;
	}

	.scrubber-input:hover:not(:disabled) ~ .scrubber-bar .scrubber-thumb,
	.scrubber-input:focus-visible ~ .scrubber-bar .scrubber-thumb {
		transform: translate(-50%, -50%) scale(1.18);
	}

	.transport {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 32px;
		margin-top: 6px;
	}

	.transport-spacer {
		flex: 1;
		min-width: 4px;
	}

	.ctl {
		display: inline-grid;
		place-items: center;
		min-width: 30px;
		height: 30px;
		padding: 0 4px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		color: var(--fn-ink);
		font-weight: 550;
		filter: none;
		transition: background-color 0.12s ease, color 0.12s ease;
	}

	.ctl:hover:not(:disabled) {
		background: var(--fn-soft);
		filter: none;
	}

	.ctl:focus-visible {
		outline: 2px solid var(--fn-focus);
		outline-offset: 2px;
	}

	.vico {
		width: 16px;
		height: 16px;
		display: block;
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.9;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.time-readout {
		font-size: 12.5px;
		font-weight: 550;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		color: var(--fn-ink);
	}

	.time-duration {
		font-weight: 400;
		color: var(--fn-muted);
	}

	.volume-group {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.volume-slider {
		width: 68px;
		height: 4px;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: 999px;
		appearance: none;
		background: linear-gradient(
			to right,
			var(--fn-accent) 0%,
			var(--fn-accent) var(--vol, 100%),
			color-mix(in srgb, var(--fn-ink) 18%, var(--fn-surface)) var(--vol, 100%)
		);
		cursor: pointer;
		font-size: 14px !important;
	}

	.volume-slider::-webkit-slider-thumb {
		appearance: none;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: var(--fn-accent);
		border: 2px solid var(--fn-surface);
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
	}

	.volume-slider::-moz-range-thumb {
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: var(--fn-accent);
		border: 2px solid var(--fn-surface);
		box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
	}

	.speed-ctl {
		min-width: 38px;
		font-size: 12px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: var(--fn-body);
	}

	.timeline-cta {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 6px 11px;
		border: 0;
		border-radius: 7px;
		background: var(--fn-accent);
		color: var(--fn-accent-contrast, #fff);
		font-size: 12px;
		font-weight: 600;
		line-height: 1.3;
		white-space: nowrap;
		filter: none;
		transition: background-color 0.12s ease, opacity 0.12s ease;
	}

	.timeline-cta:hover:not(:disabled) {
		background: color-mix(in srgb, var(--fn-accent) 90%, black);
		filter: none;
	}

	.timeline-cta:disabled {
		opacity: 0.45;
		cursor: default;
	}

	.cta-ico {
		width: 14px;
		height: 14px;
		display: block;
		flex: none;
		fill: none;
		stroke: currentColor;
		stroke-width: 2.2;
		stroke-linecap: round;
	}

	@container (max-width: 540px) {
		.timeline-cta {
			margin-left: auto;
		}
		.volume-slider {
			display: none;
		}
		.video-controls {
			padding: 10px 12px 9px;
		}
		.timeline-rail {
			margin: 0 6px;
		}
		.transport {
			gap: 5px;
		}
	}

	@container (max-width: 380px) {
		.speed-ctl {
			display: none;
		}
		.time-readout {
			font-size: 11.5px;
		}
		.timeline-cta {
			padding: 5px 8px;
			font-size: 11.5px;
		}
		.timeline-pin {
			min-width: 24px;
		}
	}

	@container (max-width: 350px) {
		.transport {
			gap: 3px;
		}
		.transport-spacer {
			display: none;
		}
		.timeline-cta {
			flex: 1 0 auto;
			justify-content: center;
		}
	}

	@media (max-width: 720px) {
		.video-stage video {
			max-height: 44dvh;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spinner,
		.pin-stem,
		.timeline-pin-badge,
		.scrubber-thumb,
		.ctl,
		.timeline-cta {
			animation: none !important;
			transition: none !important;
		}
	}
</style>
