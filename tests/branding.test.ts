import {addTeammate} from './team-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { MongoClient } from 'mongodb';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { Store } from '../src/lib/server/store.js';
import {
 DEFAULT_BRANDING,
 BRAND_COLOR_PRESETS,
 accentContrastColor,
 brandingThemeCss,
 contrastRatio,
 deriveBrandPalette,
 normalizeHexColor,
 relativeLuminance
} from '../src/lib/branding.js';
import { validateBrandAsset } from '../src/lib/server/branding-assets.js';

const ONE_PIXEL_PNG = Buffer.from(
 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
 'base64'
);
const SAFE_SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#2563eb"/></svg>');
const MINIMAL_ICO = Buffer.concat([Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0, 1, 0, 32, 0]), Buffer.alloc(16)]);

test('branding color helpers normalize hex values, enforce contrast, and produce safe CSS', () => {
 assert.equal(normalizeHexColor('#2563EB'), '#2563eb');
 assert.equal(normalizeHexColor(' #0af '), '#00aaff');
 assert.equal(normalizeHexColor('red'), null);
 assert.equal(normalizeHexColor('#12345'), null);
 assert.equal(normalizeHexColor('javascript:alert(1)'), null);

 for (const hex of [...BRAND_COLOR_PRESETS.map(preset=>preset.value),'#06b6d4','#22c55e','#777777','#ffffff','#000000','#facc15']) {
  for (const mode of Object.values(deriveBrandPalette(hex))) {
   assert.ok(contrastRatio(mode['--fn-accent-ink'],mode['--fn-soft']) >= 4.5, 'soft background contrast for '+hex);
   assert.ok(contrastRatio(mode['--fn-link'],mode['--fn-surface']) >= 4.5, 'link surface contrast for '+hex);
   if (contrastRatio(hex, mode['--fn-surface']) >= 4.5) {
    assert.equal(mode['--fn-link'], hex, 'exact primary link color when accessible for '+hex);
   }
  }
  assert.ok(contrastRatio(hex,accentContrastColor(hex)) >= 4.5, 'button contrast for '+hex);
 }
 assert.equal(accentContrastColor(DEFAULT_BRANDING.accentColor), '#ffffff');
 assert.equal(accentContrastColor('#2563eb'), '#ffffff');
 assert.equal(accentContrastColor('#facc15'), '#141416');

 for (const hex of ['#2563eb', '#059669', '#facc15', '#18181b', '#ec4899']) {
  const palette = deriveBrandPalette(hex);
  assert.equal(palette.light['--fn-accent'], hex);
  assert.equal(palette.dark['--fn-accent'], hex);
  assert.ok(contrastRatio(palette.light['--fn-accent-ink'], palette.light['--fn-surface']) >= 4.5, `light contrast for ${hex}`);
  assert.ok(contrastRatio(palette.dark['--fn-accent-ink'], palette.dark['--fn-surface']) >= 4.5, `dark contrast for ${hex}`);
  assert.ok(relativeLuminance(palette.dark['--fn-surface']) < 0.01, `dark surface stays near-black for ${hex}`);
  for (const token of ['--fn-canvas', '--fn-surface', '--fn-soft', '--fn-border'] as const) {
   const n = parseInt(palette.dark[token].slice(1), 16);
   const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
   assert.ok(Math.max(...channels) - Math.min(...channels) <= 4, `dark ${token} keeps subtle primary tint for ${hex}`);
  }
 }

 assert.equal(brandingThemeCss(DEFAULT_BRANDING.accentColor), '');
 const css = brandingThemeCss('#2563eb');
 assert.match(css, /--fn-accent:#2563eb/);
 assert.match(css, /data-theme="dark"/);
 assert.ok(!/[<>&]/.test(css));
});

test('logo and favicon rasters have separate dimension limits', () => {
 const png = Buffer.from(ONE_PIXEL_PNG);
 png.writeUInt32BE(1024, 16);
 assert.equal(validateBrandAsset('favicon', png), 'image/png');
 png.writeUInt32BE(1025, 16);
 assert.throws(() => validateBrandAsset('favicon', png), { status: 400 });
 assert.equal(validateBrandAsset('logo', png), 'image/png');
 for (const [width, height] of [[1, 0], [4097, 1], [4096, 4096], [65535, 65535]]) {
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  for (const kind of ['logo', 'favicon'] as const) assert.throws(() => validateBrandAsset(kind, png), { status: 400 });
 }
});

test('brand asset validator accepts safe images and rejects malicious SVGs or oversized files', () => {
 assert.equal(validateBrandAsset('logo', ONE_PIXEL_PNG), 'image/png');
 assert.equal(validateBrandAsset('logo', SAFE_SVG), 'image/svg+xml');
 assert.equal(validateBrandAsset('favicon', MINIMAL_ICO), 'image/x-icon');
 assert.throws(() => validateBrandAsset('logo', MINIMAL_ICO), /PNG, JPEG, WebP, GIF, or SVG/);
 assert.throws(() => validateBrandAsset('logo', Buffer.alloc(0)), /Choose a logo/);
 assert.throws(() => validateBrandAsset('logo', Buffer.alloc(1024 * 1024 + 1)), /1 MB/);
 assert.throws(() => validateBrandAsset('favicon', Buffer.alloc(256 * 1024 + 1)), /256 KB/);

 const local = Buffer.from(`<svg xmlns='http://www.w3.org/2000/svg'><linearGradient id="a"/><path fill="url('#a')"/><a href="#a"/></svg>`);
 assert.equal(validateBrandAsset('logo', local), 'image/svg+xml');
 for (const bad of [
  '<svg><g id="a"><use href="#a"/></g><use href="#a"/></svg>',
  '<svg><g xmlns="http://www.w3.org/1999/xhtml"/></svg>',
  '<svg xmlns:xlink="http://www.w3.org/1999/xlink"></svg>',
  `<svg><image href="#a'other"/></svg>`,
  '<svg><image href=#a /></svg>',
  '<svg><image src=https://example.test /></svg>',
  `<svg><path fill="url('#a)"/></svg>`,
  `<svg><path style="background:image-set('https://example.test/a.png' 1x)"/></svg>`,
  '<svg><circle style="fill:red"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"></a></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div>x</div></foreignObject></svg>',
  '<?xml-stylesheet href="remote"?><svg></svg>',
  '<svg><style>@import "remote"</style></svg>',
  '<svg><svg:script/></svg>',
  '<svg><a href="&#x6a;avascript:noop"/></svg>',
  '<!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg"></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.test/x.png"/></svg>',
  '<html><body>not an image</body></html>'
 ]) {
  assert.throws(() => validateBrandAsset('logo', Buffer.from(bad)), /Choose a valid/);
 }
});

test('white-labeling settings persist, enforce admin authorization, and apply across SSR, widget, API, and email', async () => {
 const origin = 'http://localhost:5187';
 const pepper = 'synthetic-branding-test-secret-32-bytes';
 const mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 const client = await new MongoClient(mongo.getUri()).connect();
 const store = new Store(client.db('branding_test'));
 await store.init();
 process.env.AUTH_CODE_SECRET = pepper;

 const admin = (await store.consumeLogin(await store.issueLogin('admin@example.test'), 'admin@example.test'))!;
 await addTeammate(store,'member@example.test');
 const member = (await store.consumeLogin(await store.issueLogin('member@example.test'), 'admin@example.test'))!;
 const project = await store.createProject(admin.user, { name: 'Acme Web' });
 await store.setVisitorFeedback(admin.user, String(project._id), true);
 const invite = await store.createReviewRequest(admin.user, { projectId: String(project._id), pages: ['https://acme.example.test/'], recipients: ['reviewer@example.test'] });

 const mailDir = mkdtempSync(resolve(tmpdir(), 'pindrop-branding-'));

 const app = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test', '--host', '127.0.0.1', '--port', '5187', '--strictPort'],
  {
   env: {
    ...process.env,
    APP_ENV: 'development',
    NODE_ENV: 'development',
    MAILPIT_API_URL: '',
    DEV_FILE_MAIL: 'true', DEV_MAIL_DIR: mailDir,
    PRIVATE_DEV_SETUP: 'true',
    AUTH_CODE_SECRET: pepper,
    APP_ORIGIN: origin,
    MONGODB_URI: mongo.getUri(),
    MONGODB_DATABASE: 'branding_test',
    ALLOWED_EMAIL_DOMAINS: 'example.test',
    BOOTSTRAP_ADMIN_EMAIL: 'admin@example.test'
   },
   stdio: 'ignore'
  }
 );

 const adminJson = { Origin: origin, Cookie: 'feedback_session=' + admin.token, 'Content-Type': 'application/json' };
 const memberJson = { Origin: origin, Cookie: 'feedback_session=' + member.token, 'Content-Type': 'application/json' };

 try {
  let ready = false;
  for (let i = 0; i < 150; i++) {
   try { ready = (await fetch(origin + '/api/me')).status === 401; } catch {}
   if (ready) break;
   await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'isolated app ready');

  // Defaults are publicly readable and assets 404 when unset.
  const initialRes = await fetch(origin + '/api/branding');
  assert.equal(initialRes.status, 200);
  const initial = await initialRes.json();
  assert.equal(initial.appName, 'pindrop');
  assert.equal(initial.accentColor, '#ed020a');
  assert.equal(initial.logoUrl, null);
  assert.equal((await fetch(origin + '/api/branding/logo', { headers: adminJson })).status, 404);

  // Unauthenticated, non-admin, and cross-origin mutations are rejected.
  assert.equal((await fetch(origin + '/api/branding', { method: 'PATCH', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ appName: 'Nope' }) })).status, 401);
  assert.equal((await fetch(origin + '/api/branding', { method: 'PATCH', headers: memberJson, body: JSON.stringify({ appName: 'Nope' }) })).status, 403);
  assert.equal((await fetch(origin + '/api/branding', { method: 'PATCH', headers: { ...adminJson, Origin: 'https://evil.test' }, body: JSON.stringify({ appName: 'Nope' }) })).status, 403);
  assert.equal((await fetch(origin + '/api/branding/logo', { method: 'POST', headers: { Origin: origin, Cookie: 'feedback_session=' + member.token, 'Content-Type': 'image/png' }, body: ONE_PIXEL_PNG })).status, 403);

  // Invalid values fail validation.
  assert.equal((await fetch(origin + '/api/branding', { method: 'PATCH', headers: adminJson, body: JSON.stringify({ accentColor: 'not-a-hex' }) })).status, 400);
  assert.equal((await fetch(origin + '/api/branding', { method: 'PATCH', headers: adminJson, body: JSON.stringify({ appName: '   ' }) })).status, 400);

  // Admin updates branding fields.
  const patchRes = await fetch(origin + '/api/branding', {
   method: 'PATCH',
   headers: adminJson,
   body: JSON.stringify({
    appName: 'Acme Feedback',
    workspaceLabel: 'Acme QA Portal',
    loginHeadline: 'Ship faster.\nWith clarity.',
    loginSubtitle: 'Visual feedback for every Acme team.',
    accentColor: '#2563EB',
    logoIncludesName: true
   })
  });
  assert.equal(patchRes.status, 200);
  const updated = await patchRes.json();
  assert.equal(updated.appName, 'Acme Feedback');
  assert.equal(updated.workspaceLabel, 'Acme QA Portal');
  assert.equal(updated.accentColor, '#2563eb');
  assert.equal(updated.logoIncludesName, true);

  // Admin uploads logo and favicon; malicious SVG rejected.
  assert.equal((await fetch(origin + '/api/branding/logo', { method: 'POST', headers: { Origin: origin, Cookie: 'feedback_session=' + admin.token, 'Content-Type': 'image/svg+xml' }, body: '<svg><script>alert(1)</script></svg>' })).status, 400);

  const logoUpload = await fetch(origin + '/api/branding/logo', {
   method: 'POST',
   headers: { Origin: origin, Cookie: 'feedback_session=' + admin.token, 'Content-Type': 'image/png' },
   body: ONE_PIXEL_PNG
  });
  assert.equal(logoUpload.status, 200);
  const withLogo = await logoUpload.json();
  assert.match(withLogo.logoUrl, /^\/api\/branding\/logo\?v=[a-f0-9]{16}$/);

  const faviconUpload = await fetch(origin + '/api/branding/favicon', {
   method: 'POST',
   headers: { Origin: origin, Cookie: 'feedback_session=' + admin.token, 'Content-Type': 'image/svg+xml' },
   body: SAFE_SVG
  });
  assert.equal(faviconUpload.status, 200);
  const withFavicon = await faviconUpload.json();
  assert.match(withFavicon.faviconUrl, /^\/api\/branding\/favicon\?v=[a-f0-9]{16}$/);

  // Uploaded assets serve securely with sandbox CSP and membership checks even when versioned.
  assert.equal((await fetch(origin + withLogo.logoUrl)).status, 401);
  assert.equal((await fetch(origin + withLogo.logoUrl, { headers: { ...adminJson, Origin: 'https://outside.test' } })).status, 403);
  const servedLogo = await fetch(origin + withLogo.logoUrl, { headers: adminJson });
  assert.equal(servedLogo.status, 200);
  assert.equal(servedLogo.headers.get('content-type'), 'image/png');
  assert.equal(servedLogo.headers.get('x-content-type-options'), 'nosniff');
  assert.match(servedLogo.headers.get('content-security-policy') || '', /sandbox/);
  assert.match(servedLogo.headers.get('cache-control') || '', /no-store/);
  assert.deepEqual(Buffer.from(await servedLogo.arrayBuffer()), ONE_PIXEL_PNG);

  const servedFavicon = await fetch(origin + withFavicon.faviconUrl, { headers: memberJson });
  assert.equal(servedFavicon.status, 200);
  assert.equal(servedFavicon.headers.get('content-type'), 'image/svg+xml');
  assert.match(servedFavicon.headers.get('content-security-policy') || '', /default-src 'none'; sandbox/);

  // Shared sign-in and request-access pages must not inherit any organization branding.
  for (const path of ['/login?login=inert', '/request-access']) {
   const html = await (await fetch(origin + path, { headers: adminJson })).text();
   assert.ok(html.includes('pindrop'));
   for (const value of ['Acme', '--fn-accent:#2563eb', withLogo.logoUrl, withFavicon.faviconUrl]) assert.ok(!html.includes(value));
  }

  const profileHtml = await (await fetch(origin + '/settings/profile', { headers: { Cookie: 'feedback_session=' + admin.token } })).text();
  assert.ok(profileHtml.includes('Profile · Acme Feedback'));
  assert.ok(profileHtml.includes('Signed in to Acme Feedback'));

  const whiteLabelHtml = await (await fetch(origin + '/settings/white-labeling', { headers: { Cookie: 'feedback_session=' + admin.token } })).text();
  assert.ok(whiteLabelHtml.includes('White-labeling · Acme Feedback'));
  assert.ok(whiteLabelHtml.includes('White-labeling'));

  const apiAccessHtml = await (await fetch(origin + '/settings/api-access', { headers: { Cookie: 'feedback_session=' + admin.token } })).text();
  assert.ok(apiAccessHtml.includes('API access · Acme Feedback'));
  assert.ok(apiAccessHtml.includes('API access'));

  const reviewsHtml = await (await fetch(origin + '/settings/reviews', { headers: { Cookie: 'feedback_session=' + admin.token } })).text();
  assert.ok(reviewsHtml.includes('Review guides · Acme Feedback'));
  assert.doesNotMatch(reviewsHtml, /extension|Browser devices/i);

  const joinHtml = await (await fetch(origin + '/join/' + invite.token)).text();
  assert.ok(joinHtml.includes('Review Acme Web · Acme Feedback'));
  assert.ok(joinHtml.includes('--fn-accent:#2563eb'));

  // Visitor widget uses the custom accent color.
  const widgetJs = await (await fetch(origin + '/widget/' + project._id)).text();
  assert.ok(widgetJs.includes('#2563eb'));

  // Public API discovery is generic.
  const v1 = await (await fetch(origin + '/api/v1')).json();
  assert.equal(v1.name, 'pindrop Issues API');
  const spec = await (await fetch(origin + '/api/v1/openapi.json')).json();
  assert.equal(spec.info.title, 'pindrop Issues API');

  // Sign-in email uses the platform name in its subject.
  const mailReq = await fetch(origin + '/api/auth/request', {
   method: 'POST',
   headers: { Origin: origin, 'Content-Type': 'application/json' },
   body: JSON.stringify({ email: 'member@example.test' })
  });
  assert.equal(mailReq.status, 200);
  const newMailFiles = readdirSync(mailDir);
  assert.ok(newMailFiles.length >= 1, 'login email written');
  const mailPayload = JSON.parse(readFileSync(resolve(mailDir, newMailFiles[newMailFiles.length - 1]), 'utf8'));
  assert.equal(mailPayload.subject, 'Sign in to pindrop');

  // Removing logo clears only the logo.
  const delLogo = await fetch(origin + '/api/branding/logo', {
   method: 'DELETE',
   headers: { Origin: origin, Cookie: 'feedback_session=' + admin.token }
  });
  assert.equal(delLogo.status, 200);
  const afterLogoDel = await delLogo.json();
  assert.equal(afterLogoDel.logoUrl, null);
  assert.equal(afterLogoDel.faviconUrl, withFavicon.faviconUrl);
  assert.equal((await fetch(origin + '/api/branding/logo', { headers: adminJson })).status, 404);

  // Reset restores all defaults and clears remaining assets.
  const resetRes = await fetch(origin + '/api/branding', {
   method: 'DELETE',
   headers: adminJson,
   body: '{}'
  });
  assert.equal(resetRes.status, 200);
  const reset = await resetRes.json();
  assert.equal(reset.appName, 'pindrop');
  assert.equal(reset.accentColor, '#ed020a');
  assert.equal(reset.logoUrl, null);
  assert.equal(reset.faviconUrl, null);
  assert.equal((await fetch(origin + '/api/branding/favicon', { headers: adminJson })).status, 404);
 } finally {
  if (app.exitCode === null) {
   const done = new Promise(resolve => app.once('exit', resolve));
   app.kill('SIGTERM');
   await done;
  }
  rmSync(mailDir, { recursive: true, force: true });
  await client.close();
  await mongo.stop();
 }
});
