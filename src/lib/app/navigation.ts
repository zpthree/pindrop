type SettingsPage = { href: string; title: string; label?: string };

const groups: { title: string; pages: SettingsPage[]; adminOnly?: boolean }[] = [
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
   { href: '/settings/mcp-access', title: 'MCP access' }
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
 }
];

export function settingsGroups(role?: string) {
 return groups.filter(group => !group.adminOnly || role === 'admin');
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
 notifications: { title: 'Notifications', subtitle: 'Mentions and feedback assigned to you.' },
 projects: { title: 'Projects', subtitle: 'Keep each product and its allowed origins together.' },
 users: { title: 'User profile', subtitle: 'Projects and feedback this person participates in.' }
};

export function pageHeader(view: string, pathname: string): PageHeader {
 if (view === 'settings') {
  const page = settingsPages.find(page => page.href === pathname);
  return { title: page?.title ?? 'Settings' };
 }
 return sections[view] ?? { title: 'Settings' };
}
