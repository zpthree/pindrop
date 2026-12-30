import { assigneeIds } from '#lib/app/feedback.ts';
import { loadApi, withPeople } from '#lib/app/api.ts';
import { allReactionUserIds } from '#lib/reactions.ts';
import type { PageLoad } from './$types';

export const load: PageLoad = async ({ fetch, params, url, depends, parent }) => {
 depends('app:proof-detail', 'app:workspace');
 const query = new URLSearchParams();
 const commentOffset = url.searchParams.get('commentOffset');
 const comment = url.searchParams.get('comment');
 if (commentOffset) query.set('commentOffset', commentOffset);
 if (comment) query.set('comment', comment);
 const qs = query.toString();
 const [{ users }, detail] = await Promise.all([
  parent(),
  loadApi(fetch, 'proofs/' + encodeURIComponent(params.id) + (qs ? '?' + qs : ''), url)
 ]);
 const { proof, linkedIssues = [], relatedIssues = [], activity = [], requestedChanges = [] } = detail;
 return { detail, users: await withPeople(fetch, url, users, [
  proof.createdBy,
  ...assigneeIds(proof),
  ...(proof.requiredApproverIds || []),
  ...(proof.approvals || []).map((approval: { userId: string }) => approval.userId),
  ...[...linkedIssues, ...relatedIssues].flatMap((issue: Record<string, any>) => [issue.reporterId, ...assigneeIds(issue)]),
  ...[...activity, ...requestedChanges].flatMap(item => [
   item.authorId, item.changeResolvedBy, ...(item.added || []), ...(item.removed || []), ...allReactionUserIds(item.reactions)
  ])
 ]) };
};
