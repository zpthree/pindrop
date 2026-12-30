export type CommentAction = 'require_changes' | 'approve';

export const statusLabels: Record<string, string> = {
 open: 'Open',
 in_progress: 'In progress',
 changes_required: 'Changes required',
 resolved: 'Done'
};

export function formatDate(value: string) {
 return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDueDate(value: string) {
 return new Date(value).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
}

export type Project = { _id: string; name: string };

export function projectName(projects: Project[], id: string) {
 return projects.find(project => project._id === id)?.name || 'Project';
}

export type ReportApproval = { userId: string; approvedAt: string };

export function assigneeIds(report: { assigneeIds?: string[]; assigneeId?: string | null }): string[] {
 return Array.isArray(report.assigneeIds) ? report.assigneeIds : report.assigneeId ? [report.assigneeId] : [];
}

export function requiredApproverIds(report: { assigneeIds?: string[]; assigneeId?: string | null; requiredApproverIds?: string[] }): string[] {
 const assignees = new Set(assigneeIds(report));
 if (!Array.isArray(report.requiredApproverIds)) return [];
 return [...new Set(report.requiredApproverIds.filter((id): id is string => typeof id === 'string' && assignees.has(id)))];
}

export function reportApprovals(report: { assigneeIds?: string[]; assigneeId?: string | null; requiredApproverIds?: string[]; approvals?: Array<{ userId: string; approvedAt: string }> }): ReportApproval[] {
 const required = new Set(requiredApproverIds(report));
 if (!Array.isArray(report.approvals)) return [];
 const seen = new Set<string>();
 const result: ReportApproval[] = [];
 for (const entry of report.approvals) {
  if (!entry || typeof entry.userId !== 'string' || !required.has(entry.userId) || seen.has(entry.userId)) continue;
  seen.add(entry.userId);
  result.push({ userId: entry.userId, approvedAt: entry.approvedAt });
 }
 return result;
}

export function pendingApproverIds(report: { assigneeIds?: string[]; assigneeId?: string | null; requiredApproverIds?: string[]; approvals?: Array<{ userId: string; approvedAt: string }> }): string[] {
 const required = requiredApproverIds(report);
 if (!required.length) return [];
 const approved = new Set(reportApprovals(report).map(item => item.userId));
 return required.filter(id => !approved.has(id));
}

export function resolveBlockReason(pendingApprovals: number): string {
 return pendingApprovals > 0 ? 'approval required' : '';
}

export function proofResolveBlockReason(openIssues: number, openChanges: number, pendingApprovals: number): string {
 const reasons: string[] = [];
 if (openIssues > 0) reasons.push(openIssues === 1 ? '1 open issue' : `${openIssues} open issues`);
 if (openChanges > 0) reasons.push(openChanges === 1 ? '1 requested change' : `${openChanges} requested changes`);
 if (pendingApprovals > 0) reasons.push('approval required');
 return reasons.join(', ');
}

export const issueFilterKeys = ['projectId', 'status', 'assigneeId', 'q'] as const;
export type IssueFilters = Record<(typeof issueFilterKeys)[number], string>;

export function resolveIssueFilters(
 searchParams: URLSearchParams | null,
 saved?: Partial<IssueFilters> | null
): IssueFilters {
 const hasUrlFilters = Boolean(searchParams && issueFilterKeys.some(key => searchParams.has(key)));
 const source = hasUrlFilters ? null : (saved ?? null);
 const read = (key: (typeof issueFilterKeys)[number]) => (hasUrlFilters ? searchParams!.get(key) : source?.[key]) || '';
 const rawStatus = read('status');
 return {
  projectId: read('projectId'),
  status: rawStatus === 'unresolved' ? '' : rawStatus,
  assigneeId: read('assigneeId'),
  q: read('q').trim().slice(0, 200)
 };
}

export function issueFilterQuery(filters: IssueFilters): URLSearchParams {
 const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
 if (!filters.status) params.set('status', 'unresolved');
 return params;
}

export function guestRenameLabel(user?: { name?: string } | null): string {
 return user?.name && user.name !== 'Guest' ? 'Edit name' : 'Set name';
}

export function unverifiedEmailLabel(user?: { guest?: boolean; hasContactEmail?: boolean } | null): string | null {
 if (user && !user.guest) return null;
 return user?.hasContactEmail === false ? 'No email provided' : 'Email unverified';
}
