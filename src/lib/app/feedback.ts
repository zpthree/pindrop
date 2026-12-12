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

export function assigneeIds(report: { assigneeIds?: string[]; assigneeId?: string | null }): string[] {
 return Array.isArray(report.assigneeIds) ? report.assigneeIds : report.assigneeId ? [report.assigneeId] : [];
}
