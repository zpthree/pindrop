import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { Store } from '../src/lib/server/store.js';
import {
	clampSeekTime,
	clampTooltipLeft,
	layoutTimelinePins,
	nextPlaybackRate,
	selectVideoTimelinePins,
	shouldSeekMediaOnSelect,
	timestampToPercent
} from '../src/lib/files/viewer/video-timeline.js';

function isoBox(type: string, payload: Buffer): Buffer {
	const header = Buffer.alloc(8);
	header.writeUInt32BE(8 + payload.length, 0);
	Buffer.from(type, 'latin1').copy(header, 4);
	return Buffer.concat([header, payload]);
}

function makeMp4(): Buffer {
	const ftyp = isoBox(
		'ftyp',
		Buffer.concat([
			Buffer.from('isom', 'latin1'),
			Buffer.alloc(4),
			Buffer.from('iso2avc1mp41', 'latin1')
		])
	);
	const hdlrPayload = Buffer.alloc(24);
	Buffer.from('vide', 'latin1').copy(hdlrPayload, 8);
	const moov = isoBox(
		'moov',
		Buffer.concat([
			isoBox('mvhd', Buffer.alloc(32)),
			isoBox('trak', isoBox('mdia', isoBox('hdlr', hdlrPayload)))
		])
	);
	return Buffer.concat([ftyp, moov, isoBox('mdat', Buffer.from('video-frame'))]);
}

test('video timeline pin selection filters to visible current-revision timestamped issues and sorts deterministically', () => {
	const reports = [
		{
			_id: 'r-late',
			feedbackNumber: 4,
			title: 'Lift the music',
			status: 'open',
			fileFeedback: { fileId: 'file-v2', pin: { x: 0.5, y: 0.5, timestamp: 79 } }
		},
		{
			_id: 'r-old-rev',
			feedbackNumber: 1,
			title: 'Old revision comment',
			status: 'open',
			fileFeedback: { fileId: 'file-v1', pin: { x: 0.5, y: 0.5, timestamp: 10 } }
		},
		{
			_id: 'r-no-ts',
			feedbackNumber: 2,
			title: 'General file note',
			status: 'open',
			fileFeedback: { fileId: 'file-v2', pin: { x: 0.5, y: 0.5 } }
		},
		{
			_id: 'r-bad-ts',
			feedbackNumber: 5,
			title: 'Negative timestamp',
			status: 'open',
			fileFeedback: { fileId: 'file-v2', pin: { x: 0.5, y: 0.5, timestamp: -3 } }
		},
		{
			_id: 'r-early-b',
			feedbackNumber: 6,
			title: 'Second at 12s',
			status: 'resolved',
			fileFeedback: { fileId: 'file-v2', pin: { x: 0.5, y: 0.5, timestamp: 12.4 } }
		},
		{
			_id: 'r-early-a',
			feedbackNumber: 3,
			title: 'First at 12s',
			status: 'open',
			fileFeedback: { fileId: 'file-v2', pin: { x: 0.5, y: 0.5, timestamp: 12.4 } }
		}
	];

	const pins = selectVideoTimelinePins(reports, 'file-v2', { commentsVisible: true });
	assert.deepEqual(
		pins.map((p) => ({ id: p.id, number: p.number, timestamp: p.timestamp })),
		[
			{ id: 'r-early-a', number: 3, timestamp: 12.4 },
			{ id: 'r-early-b', number: 6, timestamp: 12.4 },
			{ id: 'r-late', number: 4, timestamp: 79 }
		]
	);

	// Hiding comments hides timeline pins too
	assert.deepEqual(selectVideoTimelinePins(reports, 'file-v2', { commentsVisible: false }), []);
});

test('video timeline layout handles loading duration, duration changes, close/overlapping pins, and narrow mobile rails', () => {
	assert.equal(timestampToPercent(10, 0), null);
	assert.equal(timestampToPercent(10, Number.NaN), null);
	assert.equal(timestampToPercent(10, Number.POSITIVE_INFINITY), null);
	assert.equal(timestampToPercent(-1, 60), null);
	assert.equal(timestampToPercent(0, 60), 0);
	assert.equal(timestampToPercent(30, 60), 50);
	assert.equal(timestampToPercent(75, 60), 100);

	assert.equal(clampSeekTime(-1, 60), null);
	assert.equal(clampSeekTime(Number.NaN, 60), null);
	assert.equal(clampSeekTime(15.3, 0), 15.3);
	assert.equal(clampSeekTime(15.3, 60), 15.3);
	assert.equal(clampSeekTime(90, 60), 60);

	const pins = [
		{ id: 'a', number: 1, title: 'One', timestamp: 10, report: { _id: 'a' } },
		{ id: 'b', number: 2, title: 'Two', timestamp: 11, report: { _id: 'b' } },
		{ id: 'c', number: 3, title: 'Three', timestamp: 11, report: { _id: 'c' } },
		{ id: 'd', number: 4, title: 'Four', timestamp: 50, report: { _id: 'd' } }
	];

	// Unknown/zero duration produces no misplaced pins
	assert.deepEqual(layoutTimelinePins(pins, 0, 600), { pins: [], rowCount: 0 });
	assert.deepEqual(layoutTimelinePins(pins, Number.POSITIVE_INFINITY, 600), { pins: [], rowCount: 0 });

	// Close & identical timestamps stack onto separate rows on a 600px rail (duration 100s)
	const desktop = layoutTimelinePins(pins, 100, 600);
	assert.equal(desktop.rowCount, 3);
	assert.deepEqual(
		desktop.pins.map((p) => ({ id: p.id, row: p.row, percent: p.percent })),
		[
			{ id: 'a', row: 0, percent: 10 },
			{ id: 'b', row: 1, percent: 11 },
			{ id: 'c', row: 2, percent: 11 },
			{ id: 'd', row: 0, percent: 50 }
		]
	);

	// Duration change recalculates percentages and relaxes stacking when pins spread apart
	const shorterVideo = layoutTimelinePins(
		[
			{ id: 'a', number: 1, title: 'One', timestamp: 10, report: { _id: 'a' } },
			{ id: 'b', number: 2, title: 'Two', timestamp: 15, report: { _id: 'b' } }
		],
		20,
		600
	);
	assert.equal(shorterVideo.rowCount, 1);
	assert.deepEqual(
		shorterVideo.pins.map((p) => ({ id: p.id, row: p.row, percent: p.percent })),
		[
			{ id: 'a', row: 0, percent: 50 },
			{ id: 'b', row: 0, percent: 75 }
		]
	);

	// Shrinking to narrow mobile width stacks pins that were previously side-by-side
	const widePair = [
		{ id: 'a', number: 1, title: 'One', timestamp: 10, report: { _id: 'a' } },
		{ id: 'b', number: 2, title: 'Two', timestamp: 16, report: { _id: 'b' } }
	];
	assert.equal(layoutTimelinePins(widePair, 100, 600).rowCount, 1);
	assert.equal(layoutTimelinePins(widePair, 100, 260).rowCount, 2);

	// A dense cluster scrolls in the player. Each pin still needs its own hit target.
	const cluster = Array.from({ length: 8 }, (_, idx) => ({
		id: `p-${idx}`,
		number: idx + 1,
		title: `Pin ${idx + 1}`,
		timestamp: 20,
		report: { _id: `p-${idx}` }
	}));
	const dense = layoutTimelinePins(cluster, 100, 400);
	assert.equal(dense.rowCount, 8);
	assert.equal(new Set(dense.pins.map((pin) => pin.row)).size, 8);

	// Tooltip clamping keeps previews inside left and right edges
	assert.equal(clampTooltipLeft(200, 120, 400), 140);
	assert.equal(clampTooltipLeft(10, 120, 400), 0);
	assert.equal(clampTooltipLeft(395, 120, 400), 280);
	assert.equal(clampTooltipLeft(50, 320, 260), 0);

	// Playback rate cycling
	assert.equal(nextPlaybackRate(1), 1.25);
	assert.equal(nextPlaybackRate(1.25), 1.5);
	assert.equal(nextPlaybackRate(1.5), 2);
	assert.equal(nextPlaybackRate(2), 0.5);
	assert.equal(nextPlaybackRate(0.5), 1);
	assert.equal(nextPlaybackRate(99), 1);
});

test('selection auto-seek policy decouples video playback from selection while preserving deep links and audio behavior', () => {
	// Video: clicking sidebar issue or timeline pin does NOT seek
	assert.equal(shouldSeekMediaOnSelect('video', { fromList: true }), false);
	assert.equal(shouldSeekMediaOnSelect('video', { fromList: true, seekTimeline: false }), false);
	assert.equal(shouldSeekMediaOnSelect('video', { fromList: false, seekTimeline: false }), false);
	// Video: explicit deep-link seek IS preserved
	assert.equal(shouldSeekMediaOnSelect('video', { fromList: true, seekTimeline: true }), true);

	// Audio: preserves non-video list selection seek behavior
	assert.equal(shouldSeekMediaOnSelect('audio', { fromList: true }), true);
	assert.equal(shouldSeekMediaOnSelect('audio', { fromList: false }), false);

	// Spatial media never invokes timeline seek
	assert.equal(shouldSeekMediaOnSelect('pdf', { fromList: true, seekTimeline: true }), false);
	assert.equal(shouldSeekMediaOnSelect('image', { fromList: true, seekTimeline: true }), false);
});

test('video proof viewer renders accessible current-revision timestamp jump buttons in workspace view and isolates external review view', async () => {
	const origin = 'http://localhost:5298';
	const pepper = 'synthetic-video-timeline-test-secret-32-bytes';
	const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
	const client = await new MongoClient(mongo.getUri()).connect();
	const store = new Store(client.db('video_timeline_http_test'));
	await store.init();
	process.env.AUTH_CODE_SECRET = pepper;

	const auth = (await store.consumeLogin(await store.issueLogin('video-admin@example.test'), 'video-admin@example.test'))!;
	const project = await store.createProject(auth.user, { name: 'Video Proof Studio' });
	const projectId = String(project._id);

	const app = spawn(
		process.execPath,
		['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5298', '--strictPort'],
		{
			env: {
				...process.env,
				APP_ENV: 'development',
				NODE_ENV: 'development',
				AUTH_CODE_SECRET: pepper,
				APP_ORIGIN: origin,
				MONGODB_URI: mongo.getUri(),
				MONGODB_DATABASE: 'video_timeline_http_test'
			},
			stdio: 'ignore'
		}
	);

	const headers = {
		Cookie: 'feedback_session=' + auth.token,
		Origin: origin,
		'Content-Type': 'application/json'
	};

	try {
		let ready = false;
		for (let i = 0; i < 150; i++) {
			try {
				ready = (await fetch(origin + '/api/me')).status === 401;
			} catch {}
			if (ready) break;
			await new Promise((resolve) => setTimeout(resolve, 100));
		}
		assert.ok(ready, 'dev server became ready');

		const uploadVideo = async (name: string) => {
			const res = await fetch(
				origin + '/api/uploads?' + new URLSearchParams({ projectId, name }),
				{
					method: 'POST',
					headers: { Origin: origin, Cookie: headers.Cookie, 'Content-Type': 'video/mp4' },
					body: new Uint8Array(makeMp4())
				}
			);
			assert.equal(res.status, 201);
			return res.json();
		};

		const videoV1 = await uploadVideo('Stillwater-cut-v1.mp4');
		const videoV2 = await uploadVideo('Stillwater-cut-v2.mp4');

		const proofRes = await fetch(origin + '/api/proofs', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				projectId,
				title: 'Stillwater Trailer',
				pages: [videoV1.page],
				fileLabels: { [videoV1.id]: 'Trailer Cut' }
			})
		});
		assert.equal(proofRes.status, 201);
		const proof = await proofRes.json();

		// Create open and resolved timestamped issues on revision 1
		const rev1OpenRes = await fetch(origin + '/api/reports', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				projectId,
				proofId: proof._id,
				title: 'Soften the sunrise fade',
				description: 'Ease into the opening frame.',
				environment: 'files',
				fileFeedback: {
					source: 'upload',
					fileId: videoV1.id,
					pin: { x: 0.5, y: 0.5, timestamp: 12.5 }
				}
			})
		});
		assert.equal(rev1OpenRes.status, 201);
		const rev1Open = await rev1OpenRes.json();

		const rev1ResolvedRes = await fetch(origin + '/api/reports', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				projectId,
				proofId: proof._id,
				title: 'Old resolved audio pop',
				environment: 'files',
				fileFeedback: {
					source: 'upload',
					fileId: videoV1.id,
					pin: { x: 0.5, y: 0.5, timestamp: 30 }
				}
			})
		});
		assert.equal(rev1ResolvedRes.status, 201);
		const rev1Resolved = await rev1ResolvedRes.json();
		const resolvePatch = await fetch(origin + `/api/reports/${rev1Resolved._id}`, {
			method: 'PATCH',
			headers,
			body: JSON.stringify({ status: 'resolved' })
		});
		assert.equal(resolvePatch.status, 200);

		// Add revision 2 and create a current-revision timestamped issue
		const reviseRes = await fetch(origin + `/api/proofs/${proof._id}/file-revisions`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ currentFileId: videoV1.id, fileId: videoV2.id, source: 'upload' })
		});
		assert.equal(reviseRes.status, 201);

		const rev2OpenRes = await fetch(origin + '/api/reports', {
			method: 'POST',
			headers,
			body: JSON.stringify({
				projectId,
				proofId: proof._id,
				title: 'Hold the title card longer',
				description: 'Give one more beat before cutting to the canoe.',
				environment: 'files',
				fileFeedback: {
					source: 'upload',
					fileId: videoV2.id,
					pin: { x: 0.5, y: 0.5, timestamp: 8.2 }
				}
			})
		});
		assert.equal(rev2OpenRes.status, 201);
		const rev2Open = await rev2OpenRes.json();

		const cardFor = (html: string, id: string) => {
			const card = html.split(`data-report-id="${id}"`)[1]?.split('</article>')[0];
			assert.ok(card, `Expected issue card for ${id}`);
			return card;
		};

		// Workspace view on revision 2
		const workspaceHtml = await (
			await fetch(origin + `/files/${videoV2.id}?proofId=${proof._id}`, {
				headers: { Cookie: headers.Cookie }
			})
		).text();
		assert.ok(workspaceHtml.includes('Trailer Cut'));
		assert.ok(workspaceHtml.includes('Add timestamp note'));
		assert.ok(workspaceHtml.includes('Show resolved (1)'));
		assert.ok(workspaceHtml.includes('All comments'));
		assert.ok(workspaceHtml.includes('Current revision'));

		// Current-revision video issue gets a distinct accessible timestamp jump button
		const rev2Card = cardFor(workspaceHtml, rev2Open._id);
		assert.match(rev2Card, /class="timestamp-jump[^"]*"/);
		assert.ok(rev2Card.includes(`aria-label="Jump to 0:08 for issue ${rev2Open.feedbackNumber}"`));

		// Prior-revision video issue keeps plain timestamp text (never a jump button for rev 2's video)
		const rev1Card = cardFor(workspaceHtml, rev1Open._id);
		assert.doesNotMatch(rev1Card, /timestamp-jump/);
		assert.ok(rev1Card.includes('0:12'));
		assert.ok(rev1Card.includes('Revision 1'));

		// Resolved issue is hidden until Show resolved is enabled
		assert.ok(!workspaceHtml.includes(`data-report-id="${rev1Resolved._id}"`));

		// Deep-link to a specific video issue still renders cleanly
		const deepLinkRes = await fetch(origin + `/files/${videoV2.id}?pin=${rev2Open._id}&proofId=${proof._id}`, {
			headers: { Cookie: headers.Cookie }
		});
		assert.equal(deepLinkRes.status, 200);
		assert.ok((await deepLinkRes.text()).includes('Hold the title card longer'));

		// External review link isolates workspace issues and accepts timestamped feedback
		const reviewGuideRes = await fetch(origin + '/api/review-requests', {
			method: 'POST',
			headers,
			body: JSON.stringify({ proofId: proof._id, recipients: ['reviewer@example.test'] })
		});
		assert.equal(reviewGuideRes.status, 201);
		const reviewGuide = await reviewGuideRes.json();
		const reviewToken = new URL(reviewGuide.url).pathname.split('/').at(-1)!;

		const reviewHtml = await (
			await fetch(origin + `/files/${videoV2.id}?review=${reviewToken}&email=reviewer@example.test`)
		).text();
		assert.ok(reviewHtml.includes('Report an issue'));
		assert.ok(reviewHtml.includes('Mark current timestamp'));
		assert.ok(!reviewHtml.includes('Hold the title card longer'));
		assert.ok(!reviewHtml.includes('Soften the sunrise fade'));
		assert.ok(!reviewHtml.includes('Old resolved audio pop'));

		const reviewSubmitRes = await fetch(origin + `/files/${videoV2.id}?review=${reviewToken}`, {
			method: 'POST',
			headers: { Origin: origin },
			body: new URLSearchParams({
				title: 'External reviewer cut note',
				description: 'Trim two frames at the splice.',
				email: 'reviewer@example.test',
				name: 'Client Reviewer',
				pin: JSON.stringify({ x: 0.5, y: 0.5, timestamp: 19.4 })
			})
		});
		assert.equal(reviewSubmitRes.status, 200);
		const savedReviewIssue = await store.db
			.collection('reports')
			.findOne({ title: 'External reviewer cut note' });
		assert.ok(savedReviewIssue);
		assert.equal(savedReviewIssue.fileFeedback.fileId, videoV2.id);
		assert.equal(savedReviewIssue.fileFeedback.pin.timestamp, 19.4);
	} finally {
		if (app.exitCode === null) {
			const done = new Promise((resolve) => app.once('exit', resolve));
			app.kill('SIGTERM');
			await done;
		}
		await client.close();
		await mongo.stop();
	}
});
