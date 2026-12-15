export const statusLabels: Record<string, string> = {
 open: 'Open',
 in_progress: 'In progress',
 resolved: 'Resolved'
};

export function formatDate(value: string) {
 return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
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
