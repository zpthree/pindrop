import { checkLastPage, loadApi, requestedPage } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

const VALID_FILTERS = new Set(['all', 'unread', 'mention', 'assignment', 'newIssue']);

export const load: PageLoad = async ({ fetch, url, parent, depends }) => {
 await parent();
 depends('app:notifications');
 const rawFilter = url.searchParams.get('filter') || 'all';
 const filter = VALID_FILTERS.has(rawFilter) ? rawFilter : 'all';
 const pageNumber = requestedPage(url);
 const limit = 50;
 const offset = (pageNumber - 1) * limit;
 const params = new URLSearchParams({
  filter,
  limit: String(limit),
  offset: String(offset)
 });
 const result = await loadApi(fetch, 'notifications?' + params.toString(), url);
 checkLastPage(url, pageNumber, result.total, limit);
 return {
  filter,
  page: pageNumber,
  notifications: result.notifications as Record<string, any>[],
  total: result.total as number,
  unreadCount: result.unreadCount as number,
  limit: result.limit as number,
  offset: result.offset as number
 };
};
