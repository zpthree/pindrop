// Runs a Bombadil browser specification against an isolated live SvelteKit app
// backed by real MongoDB (mongodb-memory-server) and isolated local file mail.
//
// Usage:
//   node bombadil/run.mjs <spec-path> [options] [-- <extra bombadil args>]
//
// Options:
//   --mode test|fuzz      Bombadil browser subcommand (default: test)
//   --server dev|build    Run Vite dev server or production build/index.js (default: dev)
//   --headed              Open a visible Chromium window instead of headless mode
//   --path <route>        Override starting path on the isolated app
//   --unauthenticated     Do not attach a session cookie to the browser
//   --output-path <file>  Custom trace path (or base path for fuzz mode)
//   --no-report           Skip post-run property coverage report
//   --require-coverage    Exit non-zero if any required property branch is not reached

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { analyzeTraces, formatMarkdownReport, formatTerminalReport } from './report.mjs';

async function loadFixtures() {
 const raw = await readFile(new URL('./fixtures.json', import.meta.url), 'utf8');
 return JSON.parse(raw);
}

// Pure-Node minimal valid RGB PNG generator (no external image deps).
function makeSyntheticPng(width, height, rgb) {
 const [r, g, b] = rgb;
 const raw = Buffer.alloc(height * (1 + width * 3));
 for (let y = 0; y < height; y++) {
  const rowStart = y * (1 + width * 3);
  raw[rowStart] = 0; // filter: none
  for (let x = 0; x < width; x++) {
   const px = rowStart + 1 + x * 3;
   const border = x < 4 || y < 4 || x >= width - 4 || y >= height - 4;
   raw[px] = border ? 40 : r;
   raw[px + 1] = border ? 40 : g;
   raw[px + 2] = border ? 40 : b;
  }
 }

 const crcTable = new Uint32Array(256);
 for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
 }
 function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
 }
 function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
 }

 const ihdr = Buffer.alloc(13);
 ihdr.writeUInt32BE(width, 0);
 ihdr.writeUInt32BE(height, 4);
 ihdr[8] = 8; // bit depth
 ihdr[9] = 2; // color type RGB
 ihdr[10] = 0;
 ihdr[11] = 0;
 ihdr[12] = 0;

 const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
 return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function parseArgs(argv) {
 let spec = '';
 let mode = 'test';
 let serverMode = 'dev';
 let headed = false;
 let startPath = '';
 let unauthenticated = false;
 let outputPath = '';
 let noReport = false;
 let requireCoverage = false;
 const extra = [];

 for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--') {
   extra.push(...argv.slice(i + 1));
   break;
  }
  if (!spec && !arg.startsWith('-')) {
   spec = arg;
  } else if (arg === '--mode') {
   mode = argv[++i] || 'test';
  } else if (arg === '--server') {
   serverMode = argv[++i] || 'dev';
  } else if (arg === '--headed') {
   headed = true;
  } else if (arg === '--path') {
   startPath = argv[++i] || '';
  } else if (arg === '--unauthenticated') {
   unauthenticated = true;
  } else if (arg === '--output-path') {
   outputPath = argv[++i] || '';
  } else if (arg === '--no-report') {
   noReport = true;
  } else if (arg === '--require-coverage') {
   requireCoverage = true;
  } else {
   extra.push(arg);
  }
 }

 if (!spec) {
  console.error(
   'Usage: node bombadil/run.mjs <spec-path> [--mode test|fuzz] [--server dev|build] [--headed] [--path <route>] [--unauthenticated] [--no-report] [--require-coverage] [bombadil flags...]'
  );
  process.exit(1);
 }
 if (mode !== 'test' && mode !== 'fuzz') {
  console.error(`Invalid --mode "${mode}". Use "test" or "fuzz".`);
  process.exit(1);
 }
 if (serverMode !== 'dev' && serverMode !== 'build') {
  console.error(`Invalid --server "${serverMode}". Use "dev" or "build".`);
  process.exit(1);
 }
 return {
  spec: resolve(spec),
  mode,
  serverMode,
  headed,
  startPath,
  unauthenticated,
  outputPath,
  noReport,
  requireCoverage,
  extra
 };
}

function getFreePort() {
 return new Promise((resolvePort, reject) => {
  const server = createServer();
  server.unref();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
   const address = server.address();
   const port = typeof address === 'object' && address ? address.port : 0;
   server.close(() => resolvePort(port));
  });
 });
}

async function waitForApp(origin, app, serverMode) {
 for (let i = 0; i < 150; i++) {
  if (app.exitCode !== null) {
   throw new Error(`SvelteKit ${serverMode} server exited early with code ${app.exitCode}`);
  }
  try {
   const response = await fetch(`${origin}/api/me`);
   if (response.status === 401) return;
  } catch {
   // Server still booting.
  }
  await new Promise((r) => setTimeout(r, 150));
 }
 throw new Error(`Timed out waiting for SvelteKit app at ${origin}`);
}

async function readLatestCodeForEmail(mailDir, email, previousCount) {
 for (let i = 0; i < 60; i++) {
  const files = (await readdir(mailDir)).filter((name) => name.endsWith('.json')).sort();
  if (files.length > previousCount) {
   for (let j = files.length - 1; j >= previousCount; j--) {
    const content = JSON.parse(await readFile(join(mailDir, files[j]), 'utf8'));
    if (
     typeof content.code === 'string' &&
     /^\d{6}$/.test(content.code) &&
     (!email || String(content.to || content.email || '').toLowerCase() === email.toLowerCase())
    ) {
     return { code: content.code, fileCount: files.length };
    }
   }
  }
  await new Promise((r) => setTimeout(r, 100));
 }
 throw new Error(`Timed out waiting for local sign-in code for ${email} in temp mail dir`);
}

async function apiRequest(origin, method, path, body, cookieHeader) {
 const headers = { Origin: origin };
 if (body !== undefined) headers['Content-Type'] = 'application/json';
 if (cookieHeader) headers.Cookie = cookieHeader;
 const response = await fetch(`${origin}${path}`, {
  method,
  headers,
  body: body !== undefined ? JSON.stringify(body) : undefined
 });
 const text = await response.text();
 if (!response.ok) {
  throw new Error(`${method} ${path} failed (${response.status}): ${text}`);
 }
 return { response, data: text ? JSON.parse(text) : null };
}

async function uploadPng(origin, projectId, name, bytes, cookieHeader) {
 const qs = new URLSearchParams({ projectId, name });
 const response = await fetch(`${origin}/api/uploads?${qs}`, {
  method: 'POST',
  headers: {
   Origin: origin,
   Cookie: cookieHeader,
   'Content-Type': 'image/png'
  },
  body: bytes
 });
 const text = await response.text();
 if (!response.ok) {
  throw new Error(`POST /api/uploads (${name}) failed (${response.status}): ${text}`);
 }
 return JSON.parse(text);
}

async function signInSyntheticUser(origin, mailDir, email) {
 const existingFiles = (await readdir(mailDir)).filter((name) => name.endsWith('.json')).length;
 await apiRequest(origin, 'POST', '/api/auth/request', { email });
 const { code } = await readLatestCodeForEmail(mailDir, email, existingFiles);
 const { response: verify } = await apiRequest(origin, 'POST', '/api/auth/code', { email, code });
 const setCookie = verify.headers.get('set-cookie') || '';
 const match = /feedback_session=([^;]+)/.exec(setCookie);
 if (!match) {
  throw new Error(`Sign-in response for ${email} did not return a feedback_session cookie`);
 }
 return match[1];
}

async function seedWorkspace(origin, mailDir, fixtures) {
 // 1. Sign in bootstrap admin and update profile.
 const adminToken = await signInSyntheticUser(origin, mailDir, fixtures.adminEmail);
 const adminCookie = `feedback_session=${adminToken}`;
 if (fixtures.adminProfile) {
  await apiRequest(origin, 'PATCH', '/api/me', fixtures.adminProfile, adminCookie);
 }
 const { data: meData } = await apiRequest(origin, 'GET', '/api/me', undefined, adminCookie);
 const orgId = meData.organization.id;
 const adminUserId = meData.user._id;

 // 2. Invite and sign in second team member (enables assignees, approvals,
 //    profile browsing, and real assignment/mention notifications).
 let memberUserId = null;
 let memberCookie = null;
 if (fixtures.memberEmail) {
  await apiRequest(
   origin,
   'POST',
   `/api/organizations/${orgId}/members`,
   { email: fixtures.memberEmail, role: 'member' },
   adminCookie
  );
  const memberToken = await signInSyntheticUser(origin, mailDir, fixtures.memberEmail);
  memberCookie = `feedback_session=${memberToken}`;
  await apiRequest(origin, 'POST', `/api/organizations/${orgId}/accept`, {}, memberCookie);
  if (fixtures.memberProfile) {
   await apiRequest(origin, 'PATCH', '/api/me', fixtures.memberProfile, memberCookie);
  }
  const { data: memberMe } = await apiRequest(origin, 'GET', '/api/me', undefined, memberCookie);
  memberUserId = memberMe.user._id;
 }

 // 3. Seed projects.
 const projectsByName = new Map();
 for (const project of fixtures.projects) {
  const { data } = await apiRequest(origin, 'POST', '/api/projects', { name: project.name }, adminCookie);
  projectsByName.set(project.name, data);
 }

 // 4. Seed active URL proof for automatic linking (C17) and opt-out (C16).
 let activeProof = null;
 if (fixtures.activeProof) {
  const proofProject = projectsByName.get(fixtures.activeProof.projectName);
  const { data } = await apiRequest(
   origin,
   'POST',
   '/api/proofs',
   {
    projectId: proofProject._id,
    title: fixtures.activeProof.title,
    pages: [fixtures.activeProof.pageUrl],
    notes: fixtures.activeProof.notes || ''
   },
   adminCookie
  );
  activeProof = data;
 }

 // 5. Seed uploaded image files (Rev 1 & Rev 2) + file proof + review guide.
 let fileProof = null;
 let fileRev1 = null;
 let fileRev2 = null;
 let reviewGuidePath = null;
 if (fixtures.fileProof) {
  const fileProject = projectsByName.get(fixtures.fileProof.projectName);
  fileRev1 = await uploadPng(
   origin,
   fileProject._id,
   fixtures.fileProof.rev1Name,
   makeSyntheticPng(320, 200, [215, 232, 248]),
   adminCookie
  );
  fileRev2 = await uploadPng(
   origin,
   fileProject._id,
   fixtures.fileProof.rev2Name,
   makeSyntheticPng(320, 200, [224, 245, 224]),
   adminCookie
  );
  const { data: createdFileProof } = await apiRequest(
   origin,
   'POST',
   '/api/proofs',
   {
    projectId: fileProject._id,
    title: fixtures.fileProof.title,
    pages: [fileRev1.page],
    notes: fixtures.fileProof.notes || ''
   },
   adminCookie
  );
  fileProof = createdFileProof;

  // Create a pinned file issue on Revision 1 so revision switching displays distinct pins.
  await apiRequest(
   origin,
   'POST',
   '/api/reports',
   {
    projectId: fileProject._id,
    proofId: fileProof._id,
    title: 'Rev 1 header spacing note',
    environment: 'files',
    description: 'Header padding looks tight in revision 1.',
    fileFeedback: {
     source: 'upload',
     fileId: fileRev1.id,
     pin: { x: 0.28, y: 0.3 }
    }
   },
   adminCookie
  );

  // Add Revision 2 on the file proof.
  await apiRequest(
   origin,
   'POST',
   `/api/proofs/${fileProof._id}/file-revisions`,
   {
    source: 'upload',
    currentFileId: fileRev1.id,
    fileId: fileRev2.id
   },
   adminCookie
  );

  // Create a pinned file issue on Revision 2.
  await apiRequest(
   origin,
   'POST',
   '/api/reports',
   {
    projectId: fileProject._id,
    proofId: fileProof._id,
    title: 'Rev 2 button alignment check',
    environment: 'files',
    description: 'Check primary CTA alignment in revision 2.',
    fileFeedback: {
     source: 'upload',
     fileId: fileRev2.id,
     pin: { x: 0.62, y: 0.48 }
    }
   },
   adminCookie
  );

  // Create an active review guide referencing the file proof for guest review testing.
  const { data: guide } = await apiRequest(
   origin,
   'POST',
   '/api/review-requests',
   {
    proofId: fileProof._id,
    recipients: [fixtures.reviewerEmail || 'reviewer@bombadil.test'],
    notes: 'Please inspect the updated homepage mockup and leave feedback.'
   },
   adminCookie
  );
  if (guide?.url) {
   const parsedGuide = new URL(guide.url);
   reviewGuidePath = parsedGuide.pathname + parsedGuide.search;
  }
 }

 // 6. Seed baseline issue + rich detail issue + extra multi-status issues.
 let baselineIssue = null;
 if (fixtures.baselineIssue) {
  const issueProject = projectsByName.get(fixtures.baselineIssue.projectName);
  const { data } = await apiRequest(
   origin,
   'POST',
   '/api/reports',
   {
    projectId: issueProject._id,
    title: fixtures.baselineIssue.title,
    page: fixtures.baselineIssue.pageUrl,
    environment: fixtures.baselineIssue.environment,
    description: fixtures.baselineIssue.description || '',
    separateIssue: true
   },
   adminCookie
  );
  baselineIssue = data;
 }

 let detailIssue = null;
 if (fixtures.detailIssue) {
  const issueProject = projectsByName.get(fixtures.detailIssue.projectName);
  const { data } = await apiRequest(
   origin,
   'POST',
   '/api/reports',
   {
    projectId: issueProject._id,
    title: fixtures.detailIssue.title,
    page: fixtures.detailIssue.pageUrl,
    environment: fixtures.detailIssue.environment,
    description: fixtures.detailIssue.description || '',
    separateIssue: true
   },
   adminCookie
  );
  detailIssue = data;

  // Seed comments & notifications from the teammate so admin has real unread
  // assignment + mention notifications AND seeded discussion on detailIssue.
  if (memberCookie) {
   await apiRequest(
    origin,
    'PATCH',
    `/api/reports/${detailIssue._id}`,
    { assigneeIds: [adminUserId] },
    memberCookie
   );
   await apiRequest(
    origin,
    'POST',
    `/api/reports/${detailIssue._id}/comments`,
    {
     body: '@alex Please verify the mobile task list items.\n- [ ] Check iOS Safari padding'
    },
    memberCookie
   );
  }
  await apiRequest(
   origin,
   'POST',
   `/api/reports/${detailIssue._id}/comments`,
   {
    body: 'Initial triage note from admin.\n- [ ] Confirm button contrast'
   },
   adminCookie
  );
 }

 for (const extra of fixtures.extraIssues || []) {
  const proj = projectsByName.get(extra.projectName);
  if (!proj) continue;
  const { data: created } = await apiRequest(
   origin,
   'POST',
   '/api/reports',
   {
    projectId: proj._id,
    title: extra.title,
    page: extra.pageUrl,
    environment: extra.environment,
    description: extra.description || '',
    separateIssue: true
   },
   adminCookie
  );
  if (extra.status && extra.status !== 'open') {
   await apiRequest(
    origin,
    'PATCH',
    `/api/reports/${created._id}`,
    { status: extra.status, ...(memberUserId ? { assigneeIds: [memberUserId] } : {}) },
    adminCookie
   );
  }
 }

 return {
  sessionToken: adminToken,
  orgId,
  adminUserId,
  memberUserId,
  projects: Object.fromEntries([...projectsByName.entries()].map(([name, doc]) => [name, doc._id])),
  activeProofId: activeProof?._id ?? null,
  fileProofId: fileProof?._id ?? null,
  fileRev1Id: fileRev1?.id ?? null,
  fileRev2Id: fileRev2?.id ?? null,
  reviewGuidePath,
  baselineIssueId: baselineIssue?._id ?? null,
  detailIssueId: detailIssue?._id ?? null
 };
}

function defaultLaunchForSpec(specSlug, seeded) {
 switch (specSlug) {
  case 'create-issues':
  case 'browse-issues':
   return { path: '/issues', authenticated: true };
  case 'issue-detail':
   return { path: seeded.detailIssueId ? `/issues/${seeded.detailIssueId}` : '/issues', authenticated: true };
  case 'auth-public':
   return { path: '/login', authenticated: false };
  case 'projects-and-profiles':
   return { path: '/projects', authenticated: true };
  case 'proofs':
   return { path: '/proofs', authenticated: true };
  case 'file-viewer':
   return {
    path: seeded.fileRev2Id
     ? `/files/${seeded.fileRev2Id}${seeded.fileProofId ? `?proof=${seeded.fileProofId}` : ''}`
     : '/proofs',
    authenticated: true
   };
  case 'review-guides-guest':
   return { path: seeded.reviewGuidePath || '/login', authenticated: false };
  case 'notifications-and-settings':
   return { path: '/notifications', authenticated: true };
  case 'workspace-admin':
   return { path: '/settings/api-access', authenticated: true };
  default:
   return { path: '/issues', authenticated: true };
 }
}

function hasFlag(args, flag) {
 return args.some((arg) => arg === flag || arg.startsWith(`${flag}=`));
}

async function resolveChromeExecutable() {
 if (process.env.CHROME && existsSync(process.env.CHROME)) {
  return process.env.CHROME;
 }
 const cacheRoots = [
  process.env.PLAYWRIGHT_BROWSERS_PATH,
  join(homedir(), '.cache', 'ms-playwright'),
  join(homedir(), 'Library', 'Caches', 'ms-playwright')
 ].filter(Boolean);

 for (const root of cacheRoots) {
  if (!existsSync(root)) continue;
  const entries = (await readdir(root))
   .filter((name) => /^chromium-\d+$/.test(name))
   .sort()
   .reverse();
  for (const entry of entries) {
   for (const rel of [
    join('chrome-linux', 'chrome'),
    join('chrome-linux64', 'chrome'),
    join('chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium')
   ]) {
    const candidate = join(root, entry, rel);
    if (existsSync(candidate)) return candidate;
   }
  }
 }
 return '';
}

async function collectTraceFiles(tracePath, mode) {
 if (mode === 'test') {
  return existsSync(tracePath) ? [tracePath] : [];
 }
 const dir = dirname(tracePath);
 const ext = extname(tracePath);
 const stem = basename(tracePath, ext);
 if (!existsSync(dir)) return [];
 const entries = await readdir(dir);
 const pattern = new RegExp(
  `^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`
 );
 return entries
  .filter((name) => pattern.test(name))
  .sort((a, b) => Number(pattern.exec(a)[1]) - Number(pattern.exec(b)[1]))
  .map((name) => join(dir, name));
}

async function main() {
 const {
  spec,
  mode,
  serverMode,
  headed,
  startPath,
  unauthenticated,
  outputPath,
  noReport,
  requireCoverage,
  extra
 } = parseArgs(process.argv.slice(2));
 const fixtures = await loadFixtures();
 const port = await getFreePort();
 const origin = `http://127.0.0.1:${port}`;
 const database = `bombadil_${randomUUID().replaceAll('-', '')}`;
 const mailDir = await mkdtemp(join(tmpdir(), 'pindrop-bombadil-mail-'));
 const traceDir = resolve('.data/bombadil');
 await mkdir(traceDir, { recursive: true });

 const stamp = new Date().toISOString().replace(/[:.]/g, '-');
 const specSlug = basename(spec).replace(/\.spec\.ts$|\.ts$|\.js$/, '');
 const tracePath = outputPath
  ? resolve(outputPath)
  : join(traceDir, `${specSlug}-${mode}-${stamp}.bin`);

 if (serverMode === 'build' && !existsSync(resolve('build/index.js'))) {
  console.error('Missing build/index.js. Run `npm run build` before using `--server build`.');
  process.exit(1);
 }

 let mongo;
 let app;
 const appLogs = [];

 try {
  mongo = await MongoMemoryServer.create({
   binary: { downloadDir: resolve('.data/mongodb-binaries') },
   instance: { storageEngine: 'wiredTiger', ip: '127.0.0.1' }
  });

  const serverEnv = {
   ...process.env,
   NODE_ENV: 'development',
   APP_ENV: 'development',
   HOST: '127.0.0.1',
   PORT: String(port),
   ORIGIN: origin,
   APP_ORIGIN: origin,
   SITE_ORIGIN: '',
   BILLING_ADAPTER: '',
   MAILPIT_API_URL: '',
   MONGODB_URI: mongo.getUri(),
   MONGODB_DATABASE: database,
   BOOTSTRAP_ADMIN_EMAIL: fixtures.adminEmail,
   PRIVATE_DEV_SETUP: 'true',
   DEV_FILE_MAIL: 'true',
   DEV_MAIL_DIR: mailDir,
   AUTH_CODE_SECRET: 'synthetic-bombadil-test-pepper-at-least-32-bytes'
  };

  const serverCommand =
   serverMode === 'build'
    ? [resolve('build/index.js')]
    : [
       'node_modules/vite/bin/vite.js',
       'dev',
       '--mode',
       'test',
       '--host',
       '127.0.0.1',
       '--port',
       String(port),
       '--strictPort'
      ];

  app = spawn(process.execPath, serverCommand, {
   env: serverEnv,
   stdio: ['ignore', 'pipe', 'pipe']
  });
  app.stdout.on('data', (chunk) => appLogs.push(String(chunk)));
  app.stderr.on('data', (chunk) => appLogs.push(String(chunk)));

  await waitForApp(origin, app, serverMode);
  const seeded = await seedWorkspace(origin, mailDir, fixtures);
  const defaults = defaultLaunchForSpec(specSlug, seeded);
  const effectivePath = startPath || defaults.path;
  const attachAuthCookie = !unauthenticated && defaults.authenticated;
  const startUrl = `${origin}${effectivePath.startsWith('/') ? effectivePath : '/' + effectivePath}`;

  const bombadilArgs = ['browser', mode];
  if (!headed && !hasFlag(extra, '--headless')) {
   bombadilArgs.push('--headless');
  }
  if (!hasFlag(extra, '--no-sandbox')) {
   bombadilArgs.push('--no-sandbox');
  }
  if (!hasFlag(extra, '--chrome-grant-permissions')) {
   bombadilArgs.push('--chrome-grant-permissions', '');
  }
  if (!hasFlag(extra, '--width')) {
   bombadilArgs.push('--width', '1280');
  }
  if (!hasFlag(extra, '--height')) {
   bombadilArgs.push('--height', '900');
  }
  if (mode === 'test' && !hasFlag(extra, '--time-limit') && !hasFlag(extra, '--reproduce')) {
   bombadilArgs.push('--time-limit', '30s');
  }
  if (mode === 'fuzz') {
   if (!hasFlag(extra, '--time-limit-fuzz')) bombadilArgs.push('--time-limit-fuzz', '1m');
   if (!hasFlag(extra, '--time-limit-run')) bombadilArgs.push('--time-limit-run', '20s');
  }
  bombadilArgs.push('--output-path', tracePath);
  if (attachAuthCookie) {
   bombadilArgs.push('--cookie', `feedback_session=${seeded.sessionToken}`);
  }
  bombadilArgs.push(...extra, startUrl, spec);

  console.log(`Target: ${startUrl} (server: ${serverMode}, auth: ${attachAuthCookie ? 'admin' : 'guest'})`);
  console.log(`Spec:   ${spec}`);
  console.log(`Trace:  ${tracePath}`);
  console.log(
   `Seeded: ${Object.keys(seeded.projects).join(', ')} | users: 2 | proofs: 2 (URL + 2-rev file) | issues: 7 | review guide: ${seeded.reviewGuidePath ? 'active' : 'none'}`
  );

  const chromePath = await resolveChromeExecutable();
  const bombadilEnv = { ...process.env };
  if (chromePath) {
   bombadilEnv.CHROME = chromePath;
   bombadilEnv.PATH = `${dirname(chromePath)}:${bombadilEnv.PATH || ''}`;
  }

  const bombadilBin = resolve('node_modules/.bin/bombadil');
  let exitCode = await new Promise((resolveExit, reject) => {
   const child = spawn(bombadilBin, bombadilArgs, { stdio: 'inherit', env: bombadilEnv });
   child.on('error', reject);
   child.on('exit', (code, signal) => {
    if (signal) resolveExit(1);
    else resolveExit(code ?? 1);
   });
  });

  if (exitCode !== 0 && appLogs.length) {
   console.error('\n--- SvelteKit server output (tail) ---');
   console.error(appLogs.join('').slice(-2000));
  }

  const traceFiles = await collectTraceFiles(tracePath, mode);
  if (!noReport && traceFiles.length > 0) {
   const report = await analyzeTraces(traceFiles, { bombadilBin, specSlug });
   console.log('\n' + formatTerminalReport(report));
   const reportMdPath = tracePath.replace(/\.bin$/, '') + '-coverage.md';
   await writeFile(reportMdPath, formatMarkdownReport(report), 'utf8');
   console.log(`Coverage report saved to ${reportMdPath}`);
   if (requireCoverage && report.summary.notReachedRequired > 0 && exitCode === 0) {
    console.error(
     `\nCoverage gate failed: ${report.summary.notReachedRequired} required property check(s) were not reached.`
    );
    exitCode = 3;
   }
  }

  process.exitCode = exitCode;
 } finally {
  if (app && app.exitCode === null) {
   const exited = new Promise((r) => app.once('exit', r));
   app.kill('SIGTERM');
   await exited;
  }
  if (mongo) {
   await mongo.stop();
  }
  await rm(mailDir, { recursive: true, force: true });
 }
}

await main();
