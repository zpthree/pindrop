export const reviewGuideDays = [1, 3, 7, 28] as const;
export const defaultReviewHours = 3 * 24;
export type ReviewHours = number | 'until-revoked';

export function reviewExpiry(hours: ReviewHours) {
 return hours === 'until-revoked' ? null : new Date(Date.now() + hours * 3600000);
}
