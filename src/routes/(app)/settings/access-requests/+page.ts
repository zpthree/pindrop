import { checkLastPage, loadApi, requestedPage } from '#lib/app/api.ts';
import type { PageLoad } from './$types';

type AccessRequest = { _id: string; email: string; requestedAt: string; approvedAt?: string };

export const load: PageLoad = async ({ fetch, url, depends, parent }) => {
 await parent();
 depends('app:access-requests');
 const pageNumber = requestedPage(url);
 const { requests, total, limit, organizations, members } = await loadApi(fetch, 'access-requests?page=' + pageNumber, url);
 checkLastPage(url, pageNumber, total, limit);
 return { requests: requests as AccessRequest[], pageNumber, total, limit, organizations, members };
};
