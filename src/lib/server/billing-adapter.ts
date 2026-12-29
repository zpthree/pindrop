import { isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Db } from 'mongodb';
import type { BillingPlan, BillingSignupInfo, BillingSummary } from '../billing.js';
import { Problem } from './policy.js';

export type StorageAllowance = {
 limitBytes: number | null;
 planName: string | null;
};

export type BillingPageContext = {
 organizationId: string;
 role: 'admin' | 'member';
 userId: string;
 checkout: string | null;
 refresh: boolean;
 rateLimit: () => Promise<void>;
};

export type BillingPageState = {
 billing: BillingSummary;
 plans: BillingPlan[];
 providerName: string;
 notice: string;
};

export type BillingCheckoutContext = {
 organizationId: string;
 email: string;
 interval: string;
 planId?: unknown;
 origin: string;
};

export type BillingPortalContext = {
 organizationId: string;
 origin: string;
};

export type BillingWebhookContext = {
 payload: Buffer;
 headers: Headers;
};

export interface BillingAdapter {
 readonly providerName: string;
 upgrade(db: Db): Promise<void>;
 isEnabled(): boolean;
 isConfigured(): boolean;
 signupInfo(): BillingSignupInfo | null;
 requiresSubscription(organizationId: string): boolean;
 hasAccess(db: Db, organizationId: string): Promise<boolean>;
 storageAllowance(db: Db, organizationId: string): Promise<StorageAllowance>;
 loadBillingPage(db: Db, ctx: BillingPageContext): Promise<BillingPageState>;
 createCheckout(db: Db, ctx: BillingCheckoutContext): Promise<{ url: string }>;
 createPortal(db: Db, ctx: BillingPortalContext): Promise<{ url: string }>;
 handleWebhook(db: Db, ctx: BillingWebhookContext): Promise<{ received: true }>;
}

export const noopBillingAdapter: BillingAdapter = {
 providerName: 'Billing',
 async upgrade() {},
 isEnabled() { return false; },
 isConfigured() { return false; },
 signupInfo() { return null; },
 requiresSubscription() { return false; },
 async hasAccess() { return true; },
 async storageAllowance() { return { limitBytes: null, planName: null }; },
 async loadBillingPage() {
  throw new Problem(404, 'Billing is not enabled on this installation.');
 },
 async createCheckout() {
  throw new Problem(403, 'Billing is unavailable for this organization.');
 },
 async createPortal() {
  throw new Problem(403, 'Billing is unavailable for this organization.');
 },
 async handleWebhook() {
  throw new Problem(404, 'Billing webhook is not enabled on this installation.');
 }
};

let cached: { specifier: string; adapter: BillingAdapter } | null = null;
let loading: { specifier: string; promise: Promise<BillingAdapter> } | null = null;
let override: BillingAdapter | null = null;

function isBillingAdapter(value: unknown): value is BillingAdapter {
 if (!value || typeof value !== 'object') return false;
 const candidate = value as Record<string, unknown>;
 return typeof candidate.providerName === 'string' &&
  typeof candidate.upgrade === 'function' &&
  typeof candidate.isEnabled === 'function' &&
  typeof candidate.isConfigured === 'function' &&
  typeof candidate.signupInfo === 'function' &&
  typeof candidate.requiresSubscription === 'function' &&
  typeof candidate.hasAccess === 'function' &&
  typeof candidate.storageAllowance === 'function' &&
  typeof candidate.loadBillingPage === 'function' &&
  typeof candidate.createCheckout === 'function' &&
  typeof candidate.createPortal === 'function' &&
  typeof candidate.handleWebhook === 'function';
}

function resolveSpecifier(raw: string) {
 if (/^(?:data|https?):/i.test(raw.replace(/[\r\n\t]/g, ''))) throw new Error('Unsupported BILLING_ADAPTER scheme');
 if (raw.startsWith('file://')) return raw;
 if (raw.startsWith('.') || raw.startsWith('/') || isAbsolute(raw)) {
  return pathToFileURL(resolve(process.cwd(), raw)).href;
 }
 return raw;
}

export function setBillingAdapter(adapter: BillingAdapter | null) {
 override = adapter;
 loading = null;
 cached = null;
}

export async function loadBillingAdapter(): Promise<BillingAdapter> {
 if (override) return override;
 const specifier = process.env.BILLING_ADAPTER?.trim() || '';
 if (!specifier) {
  loading = null;
  cached = null;
  return noopBillingAdapter;
 }
 if (cached?.specifier === specifier) return cached.adapter;
 if (loading?.specifier === specifier) return loading.promise;
 const pending = loading = { specifier, promise: importAdapter(specifier) };
 try {
  const adapter = await pending.promise;
  if (loading === pending) cached = { specifier, adapter };
  return adapter;
 } finally {
  if (loading === pending) loading = null;
 }
}

async function importAdapter(specifier: string) {
 const mod = await import(/* @vite-ignore */ resolveSpecifier(specifier));
 const candidate = mod?.default ?? mod?.adapter;
 if (!isBillingAdapter(candidate)) {
  throw new Error(`Invalid BILLING_ADAPTER module: ${specifier}`);
 }
 return candidate;
}

// Fail closed if BILLING_ADAPTER is configured but not yet initialized.
export function getBillingAdapter(): BillingAdapter {
 if (override) return override;
 const specifier = process.env.BILLING_ADAPTER?.trim() || '';
 if (!specifier) return noopBillingAdapter;
 if (cached?.specifier === specifier) return cached.adapter;
 throw new Problem(503, 'Billing adapter is not initialized.');
}

export function asProblem(error: unknown): Problem | null {
 if (error instanceof Problem) return error;
 if (error instanceof Error && 'status' in error) {
  const status = (error as { status?: unknown }).status;
  const code = (error as { code?: unknown }).code;
  if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status < 500) {
   return new Problem(status, error.message, typeof code === 'string' ? code : undefined);
  }
 }
 return null;
}
