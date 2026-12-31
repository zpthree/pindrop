import MarkdownIt, { type Token } from 'markdown-it';

export type ChangelogCategory = 'added' | 'changed' | 'deprecated' | 'removed' | 'fixed' | 'security' | 'other';

export interface ChangelogSection {
 title: string;
 category: ChangelogCategory;
 bodyHtml: string;
}

export interface ChangelogRelease {
 id: string;
 title: string;
 version: string | null;
 date: string | null;
 formattedDate: string | null;
 unreleased: boolean;
 summaryHtml: string;
 sections: ChangelogSection[];
}

export type ChangelogRef = 'marketing' | 'app';

export interface ChangelogBackLink {
 href: string;
 label: string;
 isBack: boolean;
 external: boolean;
}

export function normalizeChangelogRef(raw: string | null | undefined): ChangelogRef | null {
 const value = raw?.trim().toLowerCase();
 if (value === 'marketing' || value === 'site') return 'marketing';
 if (value === 'app') return 'app';
 return null;
}

export function resolveChangelogBack(
 rawRef: string | null | undefined,
 { workspaceHref, siteOrigin }: { workspaceHref: string | null; siteOrigin: string | null }
): ChangelogBackLink {
 const ref = normalizeChangelogRef(rawRef);
 if (ref === 'marketing' && siteOrigin) {
  return { href: siteOrigin, label: 'Back to site', isBack: true, external: true };
 }
 if (ref === 'app') {
  if (workspaceHref) {
   return { href: workspaceHref, label: 'Back to workspace', isBack: true, external: false };
  }
  return { href: '/login', label: 'Back to sign in', isBack: true, external: false };
 }
 if (workspaceHref) {
  return { href: workspaceHref, label: 'Back to workspace', isBack: true, external: false };
 }
 return { href: '/login', label: 'Sign in', isBack: false, external: false };
}

export function resolveChangelogHome(
 rawRef: string | null | undefined,
 { workspaceHref, siteOrigin }: { workspaceHref: string | null; siteOrigin: string | null }
): string {
 const ref = normalizeChangelogRef(rawRef);
 if (ref === 'marketing' && siteOrigin) return siteOrigin;
 if (ref === 'app') return workspaceHref || '/login';
 return workspaceHref || siteOrigin || '/login';
}

export interface ChangelogDocument {
 title: string;
 introHtml: string;
 releases: ChangelogRelease[];
}

const markdown = MarkdownIt({ html: false, linkify: true, breaks: false });
const defaultValidate = markdown.validateLink;
markdown.validateLink = url => {
 url = url.trim();
 return !url.startsWith('//') && defaultValidate(url) &&
  (!/^[a-z][a-z0-9+.-]*:/i.test(url) || /^(https?:|mailto:)/i.test(url));
};

const defaultLinkOpen = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, i, options, env, renderer) => {
 const token = tokens[i];
 const href = String(token.attrGet('href') ?? '');
 if (/^https?:\/\//i.test(href)) {
  token.attrSet('target', '_blank');
  token.attrSet('rel', 'noopener noreferrer');
 }
 return defaultLinkOpen
  ? defaultLinkOpen(tokens, i, options, env, renderer)
  : renderer.renderToken(tokens, i, options);
};

const CATEGORIES = new Set<ChangelogCategory>(['added', 'changed', 'deprecated', 'removed', 'fixed', 'security']);

function classifyCategory(heading: string): ChangelogCategory {
 const normalized = heading.trim().toLowerCase() as ChangelogCategory;
 return CATEGORIES.has(normalized) ? normalized : 'other';
}

function inlinePlainText(token: Token | undefined): string {
 if (!token) return '';
 if (!token.children?.length) return token.content.trim();
 return token.children
  .filter(child => child.type === 'text' || child.type === 'code_inline')
  .map(child => child.content)
  .join('')
  .trim();
}

export function formatChangelogDate(isoDate: string): string | null {
 const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
 if (!match) return null;
 const year = Number(match[1]);
 const month = Number(match[2]);
 const day = Number(match[3]);
 const date = new Date(Date.UTC(year, month - 1, day));
 if (
  Number.isNaN(date.getTime()) ||
  date.getUTCFullYear() !== year ||
  date.getUTCMonth() !== month - 1 ||
  date.getUTCDate() !== day
 ) {
  return null;
 }
 return new Intl.DateTimeFormat('en-US', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC'
 }).format(date);
}

function slugify(value: string): string {
 const slug = value
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');
 return slug || 'release';
}

function parseReleaseHeading(rawHeading: string): {
 title: string;
 version: string | null;
 date: string | null;
 formattedDate: string | null;
 unreleased: boolean;
} {
 const cleaned = rawHeading.trim();
 if (/^\[?unreleased\]?$/i.test(cleaned)) {
  return { title: 'Unreleased', version: null, date: null, formattedDate: null, unreleased: true };
 }

 const dateFirst = /^\[?(\d{4}-\d{2}-\d{2})\]?(?:\s*[—–-]\s*(.+))?$/.exec(cleaned);
 if (dateFirst) {
  const date = dateFirst[1];
  const formattedDate = formatChangelogDate(date);
  const subtitle = dateFirst[2]?.trim();
  return {
   title: subtitle || formattedDate || date,
   version: null,
   date,
   formattedDate,
   unreleased: false
  };
 }

 const versionAndDate = /^\[?([^\]\s]+)\]?\s*[—–-]\s*(\d{4}-\d{2}-\d{2})(?:\s*[—–-]\s*(.+))?$/.exec(cleaned);
 if (versionAndDate) {
  const version = versionAndDate[1].trim();
  const date = versionAndDate[2];
  const formattedDate = formatChangelogDate(date);
  const subtitle = versionAndDate[3]?.trim();
  return {
   title: subtitle || version,
   version,
   date,
   formattedDate,
   unreleased: false
  };
 }

 const stripped = cleaned.replace(/^\[([^\]]+)\]$/, '$1').trim();
 return {
  title: stripped || 'Release',
  version: null,
  date: null,
  formattedDate: null,
  unreleased: false
 };
}

function renderTokens(tokens: Token[], env: Record<string, unknown>): string {
 if (!tokens.length) return '';
 return markdown.renderer.render(tokens, markdown.options, env).trim();
}

export function parseChangelog(source: string): ChangelogDocument {
 const env: Record<string, unknown> = {};
 const tokens = markdown.parse(source, env);

 let title = 'Changelog';
 const introTokens: Token[] = [];
 const usedIds = new Set<string>();

 interface PendingSection {
  title: string;
  category: ChangelogCategory;
  tokens: Token[];
 }

 interface PendingRelease {
  id: string;
  title: string;
  version: string | null;
  date: string | null;
  formattedDate: string | null;
  unreleased: boolean;
  summaryTokens: Token[];
  sections: PendingSection[];
 }

 const pendingReleases: PendingRelease[] = [];
 let currentRelease: PendingRelease | null = null;
 let currentSection: PendingSection | null = null;
 let seenH1 = false;

 for (let i = 0; i < tokens.length; i++) {
  const token = tokens[i];
  if (token.type === 'heading_open' && token.level === 0) {
   const headingText = inlinePlainText(tokens[i + 1]);
   const closeIndex = i + 2;

   if (token.tag === 'h1' && !seenH1 && !currentRelease) {
    seenH1 = true;
    if (headingText) title = headingText;
    i = closeIndex;
    continue;
   }

   if (token.tag === 'h2') {
    const parsed = parseReleaseHeading(headingText);
    const baseId = slugify(parsed.version ?? parsed.date ?? parsed.title);
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
     id = `${baseId}-${suffix++}`;
    }
    usedIds.add(id);

    currentRelease = {
     id,
     ...parsed,
     summaryTokens: [],
     sections: []
    };
    pendingReleases.push(currentRelease);
    currentSection = null;
    i = closeIndex;
    continue;
   }

   if (token.tag === 'h3' && currentRelease) {
    const sectionTitle = headingText || 'Changes';
    currentSection = {
     title: sectionTitle,
     category: classifyCategory(sectionTitle),
     tokens: []
    };
    currentRelease.sections.push(currentSection);
    i = closeIndex;
    continue;
   }
  }

  if (!currentRelease) {
   introTokens.push(token);
  } else if (currentSection) {
   currentSection.tokens.push(token);
  } else {
   currentRelease.summaryTokens.push(token);
  }
 }

 const releases: ChangelogRelease[] = [];
 for (const release of pendingReleases) {
  const summaryHtml = renderTokens(release.summaryTokens, env);
  const sections: ChangelogSection[] = [];
  for (const section of release.sections) {
   const bodyHtml = renderTokens(section.tokens, env);
   if (bodyHtml) {
    sections.push({
     title: section.title,
     category: section.category,
     bodyHtml
    });
   }
  }

  // Allow maintainers to keep an empty `## [Unreleased]` heading without rendering a blank entry.
  if (release.unreleased && !summaryHtml && !sections.length) {
   continue;
  }

  releases.push({
   id: release.id,
   title: release.title,
   version: release.version,
   date: release.date,
   formattedDate: release.formattedDate,
   unreleased: release.unreleased,
   summaryHtml,
   sections
  });
 }

 return {
  title,
  introHtml: renderTokens(introTokens, env),
  releases
 };
}
