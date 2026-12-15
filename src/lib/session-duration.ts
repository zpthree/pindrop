export const DEFAULT_SESSION_DAYS = 7;
export const SESSION_DURATION_PRESETS = [7, 14, 30] as const;
export const MAX_SESSION_DAYS = 3650;
// Modern browsers clamp persistent cookie Max-Age to 400 days.
export const NO_LIMIT_COOKIE_MAX_AGE = 400 * 86400;

export type SessionDays = number | null;
export type SessionDurationChoice = '7' | '14' | '30' | 'custom' | 'unlimited';

export function effectiveSessionDays(value: number | null | undefined): SessionDays {
 return value === undefined ? DEFAULT_SESSION_DAYS : value;
}

export function sessionExpiry(days: SessionDays, now = Date.now()): Date | null {
 return days === null ? null : new Date(now + days * 86400e3);
}

export function sessionCookieMaxAge(days: SessionDays): number {
 return days === null ? NO_LIMIT_COOKIE_MAX_AGE : Math.min(days * 86400, NO_LIMIT_COOKIE_MAX_AGE);
}

export function sessionDurationChoice(days: SessionDays): SessionDurationChoice {
 if (days === null) return 'unlimited';
 if ((SESSION_DURATION_PRESETS as readonly number[]).includes(days)) return String(days) as '7' | '14' | '30';
 return 'custom';
}
