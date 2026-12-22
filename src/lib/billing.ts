export const intervals = ['month', 'year'] as const;
export type BillingInterval = (typeof intervals)[number];

export type BillingPlan = {
 id: string;
 name: string;
 storageBytes: number | null;
 prices: Record<BillingInterval, number>;
};

export type BillingSignupInfo = {
 trialDays: number;
 plans: BillingPlan[];
};

export type BillingSummary = {
 status: string;
 planId: string | null;
 planName: string | null;
 interval: BillingInterval | null;
 currentPeriodEnd: number | null;
 trialEnd: number | null;
 cancelAtPeriodEnd: boolean;
 hasAccess: boolean;
 configured: boolean;
 hasCustomer: boolean;
 trialDays: number;
 canCheckout: boolean;
};

export type StorageUsage = {
 usedBytes: number;
 limitBytes: number | null;
 planName: string | null;
};

export function isInterval(value: unknown): value is BillingInterval {
 return intervals.some(interval => interval === value);
}

export function formatPlanRate(plan: BillingPlan) {
 const { month, year } = plan.prices;
 return `$${month} a month or $${year} a year`;
}

export function formatPlanSummary(plan: BillingPlan) {
 if (plan.storageBytes !== null) {
  return `includes ${formatBytes(plan.storageBytes)} of shared storage for ${formatPlanRate(plan)}.`;
 }
 return `is ${formatPlanRate(plan)}.`;
}

export function formatBytes(bytes: number) {
 if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
 const units = ['B', 'kB', 'MB', 'GB', 'TB'];
 let i = 0;
 while (i < units.length - 1 && Number(bytes.toFixed(2)) >= 1000) {
  bytes /= 1000;
  i++;
 }
 return Number(bytes.toFixed(2)) + ' ' + units[i];
}
