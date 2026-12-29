import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { Binary, MongoClient, ObjectId } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { formatBytes } from '../src/lib/billing.js';
import { loginHtml } from '../src/lib/email-html.js';
import {
 asProblem, getBillingAdapter, loadBillingAdapter, noopBillingAdapter, setBillingAdapter,
 type BillingAdapter
} from '../src/lib/server/billing-adapter.js';
import { ORIGINAL_ORG } from '../src/lib/server/organizations.js';
import { storageUsage, withStorage } from '../src/lib/server/storage.js';
import { Store, type User } from '../src/lib/server/store.js';

const env = { ...process.env };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNg+A8AAQIBAEK+vGgAAAAASUVORK5CYII=', 'base64');
let mongo: MongoMemoryServer, client: MongoClient, root: Store;

before(async () => {
 delete process.env.BILLING_ADAPTER;
 setBillingAdapter(null);
 process.env.AUTH_CODE_SECRET = 'synthetic-adapter-test-secret-32-bytes';
 mongo = await MongoMemoryServer.create({ binary: { downloadDir: '.data/mongodb-binaries' } });
 client = await new MongoClient(mongo.getUri()).connect();
 root = new Store(client.db('billing_adapter'));
 await root.init();
});

after(async () => {
 setBillingAdapter(null);
 process.env = env;
 await client?.close();
 await mongo?.stop();
});

test('formatBytes uses decimal units and promotes rounded values at unit boundaries', () => {
 for (const bytes of [0, -5, NaN, Infinity, -Infinity]) assert.equal(formatBytes(bytes), '0 B');
 assert.equal(formatBytes(999), '999 B');
 assert.equal(formatBytes(999_994), '999.99 kB');
 assert.equal(formatBytes(999_995), '1 MB');
 assert.equal(formatBytes(999_999_999), '1 GB');
 assert.equal(formatBytes(10_000_000_000), '10 GB');
});

test('loginHtml uses verification copy for signup intent and sign-in copy by default', () => {
 const signin = loginHtml('pindrop', 'https://app.usepindrop.com/?login=tok', '123456');
 assert.match(signin, /Welcome back/);
 assert.match(signin, /Sign in to pindrop/);
 const signup = loginHtml('pindrop', 'https://app.usepindrop.com/?login=tok', '123456', true);
 assert.match(signup, /Verify your email/);
 assert.match(signup, /Verify email/);
 assert.doesNotMatch(signup, /Welcome back/);
});

test('default mode uses noopBillingAdapter with unlimited storage and fails closed on invalid BILLING_ADAPTER', async () => {
 delete process.env.BILLING_ADAPTER;
 assert.equal(await loadBillingAdapter(), noopBillingAdapter);
 assert.equal(getBillingAdapter(), noopBillingAdapter);
 assert.equal(noopBillingAdapter.isEnabled(), false);
 assert.equal(noopBillingAdapter.isConfigured(), false);
 assert.equal(noopBillingAdapter.signupInfo(), null);
 assert.equal(await noopBillingAdapter.hasAccess(root.db, '000000000000000000000002'), true);

 process.env.BILLING_ADAPTER = './nonexistent-adapter-module.mjs';
 assert.throws(() => getBillingAdapter(), { status: 503 });
 await assert.rejects(loadBillingAdapter());
 delete process.env.BILLING_ADAPTER;
 assert.equal(await loadBillingAdapter(), noopBillingAdapter);
});

test('foreign adapter errors expose only integer client statuses', () => {
 for (const status of [400.5, 500, 599, '400']) assert.equal(asProblem(Object.assign(new Error('private'), { status })), null);
 assert.equal(asProblem(Object.assign(new Error('bad request'), { status: 422 }))?.status, 422);
});

test('adapter loading rejects remote schemes and shares a failing validation until retry', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'billing-load-'));
 try {
  for (const scheme of ['DATA:', 'http:', 'HTTPS:']) {
   process.env.BILLING_ADAPTER = scheme + '//example.test';
   await assert.rejects(loadBillingAdapter(), /Unsupported/);
  }
  process.env.BILLING_ADAPTER = join(dir, 'invalid.mjs');
  writeFileSync(process.env.BILLING_ADAPTER, "let n=0; export default { get providerName(){ throw Error('attempt '+ ++n) } }");
  await Promise.all([1, 2].map(() => assert.rejects(loadBillingAdapter(), /attempt 1/)));
  await assert.rejects(loadBillingAdapter(), /attempt 2/);
 } finally {
  delete process.env.BILLING_ADAPTER;
  rmSync(dir, { recursive: true, force: true });
 }
});

test('in-memory custom adapter enforces access gates and storage limits', async () => {
 const allowed = new Set<string>();
 const limits = new Map<string, number | null>();
 const custom: BillingAdapter = {
  ...noopBillingAdapter,
  providerName: 'TestPay',
  isEnabled: () => true,
  isConfigured: () => true,
  signupInfo: () => ({
   trialDays: 7,
   plans: [{ id: 'starter', name: 'Starter', storageBytes: 100, prices: { month: 10, year: 100 } }]
  }),
  requiresSubscription: (id) => id !== ORIGINAL_ORG,
  hasAccess: async (_db, id) => id === ORIGINAL_ORG || allowed.has(id),
  storageAllowance: async (_db, id) => ({
   limitBytes: id === ORIGINAL_ORG ? null : (limits.get(id) ?? 100),
   planName: id === ORIGINAL_ORG ? null : 'Starter'
  })
 };
 setBillingAdapter(custom);
 try {
  const admin: User = { _id: new ObjectId(), email: 'founder@adapter.test', role: 'admin' };
  const id = await root.organizations.create(admin.email, 'Adapter team');
  const team = root.forOrganization(id);
  assert.equal(await root.organizations.hasAccess(id), false);
  allowed.add(id);
  assert.equal(await root.organizations.hasAccess(id), true);

  assert.deepEqual(await storageUsage(team), { usedBytes: 0, limitBytes: 100, planName: 'Starter' });
  await withStorage(team, 60, async () => {
   await team.db.collection('uploads').insertOne({ ...team.scope, bytes: new Binary(Buffer.alloc(60)) });
   return true;
  });
  await assert.rejects(withStorage(team, 50, async () => true), { status: 409, code: 'STORAGE_LIMIT_EXCEEDED' });
  limits.set(id, 200);
  await withStorage(team, 50, async () => {
   await team.db.collection('uploads').insertOne({ ...team.scope, bytes: new Binary(Buffer.alloc(50)) });
   return true;
  });
  assert.equal((await storageUsage(team)).usedBytes, 110);
 } finally {
  setBillingAdapter(null);
 }
});

test('a reconciled storage reservation cannot refund a newer write', async () => {
 const team = root.forOrganization(String(new ObjectId()));
 const counters = team.db.collection<{ _id: string; pending: number; reservations: string[]; updatedAt: Date }>('organizationStorage');
 const key = { _id: team.organizationId };
 const ready = Promise.withResolvers<void>();
 const write = Promise.withResolvers<void>();
 const old = withStorage(team, 40, async () => {
  ready.resolve();
  await write.promise;
 });
 await ready.promise;
 await counters.updateOne(key, { $set: { updatedAt: new Date(0) } });
 assert.equal((await storageUsage(team)).usedBytes, 0);
 await withStorage(team, 70, async () => {
  write.reject(Error('failed'));
  await assert.rejects(old, /failed/);
  assert.equal((await storageUsage(team)).usedBytes, 70);
  assert.equal((await counters.findOne(key))?.pending, 1);
  return true;
 });
 assert.deepEqual((await counters.findOne(key))?.reservations, []);
});

test('runtime BILLING_ADAPTER module integrates with HTTP billing, checkout, webhook, and access gating', async () => {
 const dir = mkdtempSync(join(tmpdir(), 'pindrop-adapter-'));
 const adapterPath = join(dir, 'adapter.mjs');
 writeFileSync(adapterPath, `
const ORIGINAL_ORG = '000000000000000000000001';
const plans = [{ id: 'starter', name: 'Starter', storageBytes: 1000, prices: { month: 15, year: 150 } }];
export default {
 providerName: 'MockPay',
 async upgrade() {},
 isEnabled() { return true; },
 isConfigured() { return true; },
 signupInfo() { return { trialDays: 7, plans }; },
 requiresSubscription(orgId) { return orgId !== ORIGINAL_ORG; },
 async hasAccess(db, orgId) {
  if (orgId === ORIGINAL_ORG) return true;
  const doc = await db.collection('mockSubs').findOne({ _id: orgId });
  return doc?.status === 'active';
 },
 async storageAllowance(db, orgId) {
  if (orgId === ORIGINAL_ORG) return { limitBytes: null, planName: null };
  return { limitBytes: 1000, planName: 'Starter' };
 },
 async loadBillingPage(db, ctx) {
  const active = await this.hasAccess(db, ctx.organizationId);
  return {
   providerName: 'MockPay',
   plans,
   notice: '',
   billing: {
    status: active ? 'active' : 'none',
    planId: 'starter',
    planName: 'Starter',
    interval: active ? 'month' : null,
    currentPeriodEnd: active ? Date.now() + 86400000 : null,
    trialEnd: null,
    cancelAtPeriodEnd: false,
    hasAccess: active,
    configured: true,
    hasCustomer: active,
    trialDays: active ? 0 : 7,
    canCheckout: !active
   }
  };
 },
 async createCheckout(_db, ctx) {
  if (ctx.interval === 'unsafe') return { url: 'javascript:alert(1)' };
  if (ctx.interval === 'private') throw Object.assign(Error('secret'), {status: 502});
  if (!ctx.interval || typeof ctx.interval !== 'string' || !ctx.interval.trim()) throw Error('missing');
  if (ctx.interval !== 'month' && ctx.interval !== 'year') {
   const err = new Error('Choose a monthly or yearly plan.');
   err.status = 400;
   throw err;
  }
  return { url: 'https://checkout.mockpay.test/session?org=' + ctx.organizationId };
 },
 async createPortal() {
  return { url: 'https://portal.mockpay.test/session' };
 },
 async handleWebhook(db, ctx) {
  const sig = ctx.headers.get('x-mock-signature');
  if (sig !== 'valid') {
   const err = new Error('Invalid signature');
   err.status = 400;
   throw err;
  }
  const event = JSON.parse(ctx.payload.toString());
  if (event.organizationId) {
   await db.collection('mockSubs').updateOne({ _id: event.organizationId }, { $set: { status: event.status } }, { upsert: true });
  }
  return { received: true };
 }
};
`);
 const origin = 'http://127.0.0.1:5196';
 const ownerEmail = 'owner@runtime.test', founderEmail = 'founder@runtime.test';
 const store = new Store(client.db('runtime_adapter'));
 const app = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'dev', '--mode', 'test',
  '--host', '127.0.0.1', '--port', '5196', '--strictPort'], {
  env: {
   ...process.env,
   APP_ENV: 'development',
   NODE_ENV: 'development',
   APP_ORIGIN: origin,
   BILLING_ADAPTER: adapterPath,
   BOOTSTRAP_ADMIN_EMAIL: ownerEmail,
   MONGODB_URI: mongo.getUri(),
   MONGODB_DATABASE: store.db.databaseName
  },
  stdio: 'ignore'
 });
 const req = (cookie: string, path: string, body?: object) => fetch(origin + path, {
  redirect: 'manual',
  method: body ? 'POST' : 'GET',
  headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body)
 });
 async function login(email: string) {
  const response = await req('', '/api/auth/consume', { token: await store.issueLogin(email) });
  assert.equal(response.status, 200);
  return { cookie: response.headers.get('set-cookie')!.split(';')[0], userId: (await response.json()).user._id };
 }
 try {
  for (let i = 0; ; i++) {
   if ((await req('', '/api/me').catch(() => null))?.status === 401) break;
   assert.ok(app.exitCode === null && i < 150, 'Vite failed to serve requests');
   await delay(100);
  }
  // Access requests redirect to /signup when billing adapter is configured.
  const requestAccessRes = await req('', '/request-access');
  assert.equal(requestAccessRes.status, 303);
  assert.equal(requestAccessRes.headers.get('location'), '/signup');
  assert.equal((await req('', '/api/access-requests', { email: founderEmail })).status, 409);

  // Dedicated /signup flow and cross-linking with /login.
  const signupRes = await req('', '/signup');
  assert.equal(signupRes.status, 200);
  const signupHtml = await signupRes.text();
  assert.match(signupHtml, /Start your[\s\S]*free trial/);
  assert.match(signupHtml, /Continue with email/);
  assert.match(signupHtml, /aria-label="Setup steps"/);
  assert.match(signupHtml, /href="\/login"/);
  const loginHtmlRes = await (await req('', '/login')).text();
  assert.match(loginHtmlRes, /Send sign-in code/);
  assert.match(loginHtmlRes, /href="\/signup"/);

  const owner = await login(ownerEmail);
  assert.equal((await req(owner.cookie, '/issues')).status, 200);
  assert.equal((await req(owner.cookie, '/billing')).status, 303);
  const ownerSignup = await req(owner.cookie, '/signup');
  assert.equal(ownerSignup.status, 303);
  assert.equal(ownerSignup.headers.get('location'), '/issues');

  const founder = await login(founderEmail);
  const founderSignupBeforeOrg = await req(founder.cookie, '/signup');
  assert.equal(founderSignupBeforeOrg.status, 303);
  assert.equal(founderSignupBeforeOrg.headers.get('location'), '/organizations');
  const setupHtml = await (await req(founder.cookie, '/organizations')).text();
  assert.match(setupHtml, /aria-label="Setup steps"/);
  assert.match(setupHtml, /Starter/);
  assert.match(setupHtml, /\$15 a month or \$150 a year/);

  const created = await req(founder.cookie, '/api/organizations', { name: 'Runtime Team' });
  assert.equal(created.status, 201);
  const orgId: string = (await created.json()).id;

  const founderSignupUnpaid = await req(founder.cookie, '/signup');
  assert.equal(founderSignupUnpaid.status, 303);
  assert.equal(founderSignupUnpaid.headers.get('location'), '/billing');
  const resume = await req(founder.cookie, '/signup?next=%2Fproofs');
  assert.equal(resume.headers.get('location'), '/billing?next=%2Fproofs');

  assert.equal((await req(founder.cookie, '/api/projects')).status, 402);
  assert.equal((await req(founder.cookie, '/issues')).status, 303);
  const billingHtml = await (await req(founder.cookie, '/billing')).text();
  assert.match(billingHtml, /aria-label="Setup steps"/);
  assert.match(billingHtml, /Continue to MockPay/);

  const checkoutRes = await req(founder.cookie, '/api/billing/checkout', {
   organizationId: orgId, userId: founder.userId, interval: 'month', planId: 'starter'
  });
  assert.equal(checkoutRes.status, 200);
  assert.equal((await checkoutRes.json()).url, 'https://checkout.mockpay.test/session?org=' + orgId);

  const account = { organizationId: orgId, userId: founder.userId };
  for (const interval of [null, {}, ' ']) assert.equal((await req(founder.cookie, '/api/billing/checkout', { ...account, interval })).status, 400);
  for (const interval of ['unsafe', 'private']) {
   const failure = await req(founder.cookie, '/api/billing/checkout', { ...account, interval });
   assert.equal(failure.status, 503);
   assert.doesNotMatch(await failure.text(), /secret|javascript/);
  }
  assert.equal((await req(founder.cookie, '/api/billing/portal', account)).status, 200);
  const large = await fetch(origin + '/api/billing/webhook', { method: 'POST', body: Buffer.alloc(1024 * 1024 + 1) });
  assert.equal(large.status, 413);
  assert.equal(large.headers.get('connection'), 'close');
  assert.equal(large.headers.get('cache-control'), 'no-store');
  const badWebhook = await fetch(origin + '/api/billing/webhook', {
   method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ organizationId: orgId, status: 'active' })
  });
  assert.equal(badWebhook.status, 400);

  const goodWebhook = await fetch(origin + '/api/billing/webhook', {
   method: 'POST',
   headers: { 'x-mock-signature': 'valid' },
   body: JSON.stringify({ organizationId: orgId, status: 'active' })
  });
  assert.equal(goodWebhook.status, 200);
  assert.equal((await req(founder.cookie, '/issues')).status, 200);
  assert.deepEqual(await (await req(founder.cookie, '/api/storage')).json(), { usedBytes: 0, limitBytes: 1000, planName: 'Starter' });
 } finally {
  if (app.exitCode === null && app.signalCode === null) {
   const done = once(app, 'exit');
   app.kill('SIGTERM');
   await done;
  }
  rmSync(dir, { recursive: true, force: true });
 }
});
