type SettingsPage = { href: string; title: string; label?: string };

const groups: { title: string; pages: SettingsPage[]; adminOnly?: boolean; ownerOnly?: boolean }[] = [
 {
  title: 'Profile settings',
  pages: [
   { href: '/settings/profile', title: 'Profile' },
   { href: '/settings/appearance', title: 'Appearance' }
  ]
 },
 {
  title: 'Account settings',
  pages: [
   { href: '/settings/api-access', title: 'API access' },
   { href: '/settings/mcp-access', title: 'MCP access' },
   { href: '/settings/email-notifications', title: 'Email notifications' }
  ]
 },
 {
  title: 'Organization settings',
  adminOnly: true,
  pages: [
   { href: '/settings/organization', title: 'General' },
   { href: '/settings/organization/members', title: 'Members & invitations' },
   { href: '/settings/reviews', title: 'Review guides' },
   { href: '/settings/white-labeling', title: 'White-labeling' }
  ]
 },
 {
  title: 'Site settings',
  adminOnly: true,
  ownerOnly: true,
  pages: [{ href: '/settings/access-requests', title: 'Access requests' }]
 }
];

export function settingsGroups(role?: string, siteOwner = false) {
 return groups.filter(group => (!group.adminOnly || role === 'admin') && (!group.ownerOnly || siteOwner));
}

export function adminSetting(path: string) {
 return groups.some(group => group.adminOnly && group.pages.some(page => page.href === path));
}

const settingsPages = groups.flatMap(group => group.pages);
type PageHeader = { title: string; heading?: string; subtitle?: string };
const sections: Record<string, PageHeader> = {
 feedback: {
  title: 'Feedback',
  heading: 'All feedback',
  subtitle: 'Track, filter, and respond to feedback across your projects.'
 },
 proofs: {
  title: 'Proofs',
  heading: 'Proofs',
  subtitle: 'Create a proof for pages or files, then request reviews and track linked issues.'
 },
 folders: {
  title: 'Files',
  heading: 'Connected files',
  subtitle: 'Overview of all local and shared folders and files connected across your projects and proofs.'
 },
 notifications: { title: 'Notifications', subtitle: 'Mentions, assignments, and new issues.' },
 projects: { title: 'Projects', subtitle: 'Manage project members and visitor feedback.' },
 users: { title: 'User profile', subtitle: 'Projects and feedback this person participates in.' }
};

export function pageHeader(view: string, pathname: string): PageHeader {
 if (view === 'settings') {
  const page = settingsPages.find(page => page.href === pathname);
  return { title: page?.title ?? 'Settings' };
 }
 return sections[view] ?? { title: 'Settings' };
}
