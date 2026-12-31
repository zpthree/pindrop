import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { formatChangelogDate, normalizeChangelogRef, parseChangelog, resolveChangelogBack, resolveChangelogHome } from '../src/lib/changelog.js';

test('parseChangelog parses Keep a Changelog releases, categories, and inline markdown', () => {
 const source = [
  '# Release Notes',
  '',
  'Notable updates to the app. See [Keep a Changelog](https://keepachangelog.com/).',
  '',
  '## [Unreleased]',
  '',
  '## [1.2.0] - 2026-12-22',
  '',
  'Highlights for the December release.',
  '',
  '### Added',
  '- Added `/changelog` route with `CHANGELOG.md` rendering.',
  '- Added **team signup** support.',
  '',
  '### Fixed',
  '- Fixed broken redirect on `/login`.',
  '',
  '## 2026-12-15 — Workflow updates',
  '',
  '### Changed',
  '- Updated inbox filter defaults.',
  '',
  '### Security',
  '- Hardened cookie flags.'
 ].join('\n');

 const doc = parseChangelog(source);
 assert.equal(doc.title, 'Release Notes');
 assert.match(doc.introHtml, /href="https:\/\/keepachangelog\.com\/"[^>]*target="_blank"[^>]*rel="noopener noreferrer"/);

 // Empty Unreleased section is omitted so maintainers can keep a placeholder header.
 assert.equal(doc.releases.length, 2);

 const [first, second] = doc.releases;
 assert.equal(first.id, '1-2-0');
 assert.equal(first.version, '1.2.0');
 assert.equal(first.date, '2026-12-22');
 assert.equal(first.formattedDate, 'December 22, 2026');
 assert.equal(first.unreleased, false);
 assert.match(first.summaryHtml, /Highlights for the December release\./);
 assert.deepEqual(first.sections.map(s => [s.title, s.category]), [
  ['Added', 'added'],
  ['Fixed', 'fixed']
 ]);
 assert.match(first.sections[0].bodyHtml, /<code>\/changelog<\/code>/);
 assert.match(first.sections[0].bodyHtml, /<strong>team signup<\/strong>/);

 assert.equal(second.id, '2026-12-15');
 assert.equal(second.version, null);
 assert.equal(second.date, '2026-12-15');
 assert.equal(second.title, 'Workflow updates');
 assert.deepEqual(second.sections.map(s => [s.title, s.category]), [
  ['Changed', 'changed'],
  ['Security', 'security']
 ]);
});

test('parseChangelog includes non-empty Unreleased entries and deduplicates release anchors', () => {
 const source = [
  '# Changelog',
  '',
  '## [Unreleased]',
  '',
  '### Added',
  '- Upcoming feature.',
  '',
  '## 2026-12-22',
  '### Fixed',
  '- First fix.',
  '',
  '## 2026-12-22',
  '### Fixed',
  '- Second fix.'
 ].join('\n');

 const doc = parseChangelog(source);
 assert.equal(doc.releases.length, 3);
 assert.equal(doc.releases[0].unreleased, true);
 assert.equal(doc.releases[0].id, 'unreleased');
 assert.equal(doc.releases[1].id, '2026-12-22');
 assert.equal(doc.releases[2].id, '2026-12-22-2');
});

test('parseChangelog escapes raw HTML and blocks unsafe link schemes', () => {
 const source = [
  '# Changelog',
  '',
  '## 2026-12-22',
  '',
  '### Fixed',
  '- <script>alert(1)</script> [bad](javascript:alert(1)) [remote](//example.test) [safe](/inbox)'
 ].join('\n');

 const doc = parseChangelog(source);
 const html = doc.releases[0].sections[0].bodyHtml;
 assert.doesNotMatch(html, /<script|href="javascript:|href="\/\//i);
 assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
 assert.match(html, /href="\/inbox"/);
 assert.doesNotMatch(html, /href="\/inbox"[^>]*target="_blank"/);
});

test('formatChangelogDate rejects invalid calendar dates', () => {
 assert.equal(formatChangelogDate('2026-12-22'), 'December 22, 2026');
 assert.equal(formatChangelogDate('2026-02-30'), null);
 assert.equal(formatChangelogDate('not-a-date'), null);
});

test('repository CHANGELOG.md parses cleanly with titled dated milestones', () => {
 const raw = readFileSync(resolve(process.cwd(), 'CHANGELOG.md'), 'utf8');
 const doc = parseChangelog(raw);
 assert.equal(doc.title, 'Changelog');
 assert.ok(doc.releases.length >= 7, 'CHANGELOG.md should contain the milestone entries');
 for (const release of doc.releases) {
  assert.ok(release.id.length > 0);
  assert.ok(release.date && release.formattedDate, `release ${release.id} should have a valid date`);
  assert.notEqual(release.title, release.formattedDate, `release ${release.id} should have a distinct milestone title`);
  assert.ok(release.summaryHtml.length > 0 || release.sections.length > 0, `release ${release.id} should have content`);
 }
});

test('resolveChangelogBack and resolveChangelogHome follow ref query params safely', () => {
 const siteOrigin = 'https://usepindrop.com';

 assert.equal(normalizeChangelogRef('marketing'), 'marketing');
 assert.equal(normalizeChangelogRef(' SITE '), 'marketing');
 assert.equal(normalizeChangelogRef('app'), 'app');
 assert.equal(normalizeChangelogRef('https://evil.example'), null);
 assert.equal(normalizeChangelogRef(null), null);

 // Marketing ref points back to SITE_ORIGIN whether signed in or signed out.
 assert.deepEqual(resolveChangelogBack('marketing', { workspaceHref: null, siteOrigin }), {
  href: siteOrigin,
  label: 'Back to site',
  isBack: true,
  external: true
 });
 assert.deepEqual(resolveChangelogBack('marketing', { workspaceHref: '/issues', siteOrigin }), {
  href: siteOrigin,
  label: 'Back to site',
  isBack: true,
  external: true
 });
 assert.equal(resolveChangelogHome('marketing', { workspaceHref: '/issues', siteOrigin }), siteOrigin);

 // Marketing ref falls back gracefully when SITE_ORIGIN is not configured.
 assert.deepEqual(resolveChangelogBack('marketing', { workspaceHref: '/issues', siteOrigin: null }), {
  href: '/issues',
  label: 'Back to workspace',
  isBack: true,
  external: false
 });
 assert.deepEqual(resolveChangelogBack('marketing', { workspaceHref: null, siteOrigin: null }), {
  href: '/login',
  label: 'Sign in',
  isBack: false,
  external: false
 });

 // App ref points back to the app workspace when signed in or /login when signed out.
 assert.deepEqual(resolveChangelogBack('app', { workspaceHref: '/issues', siteOrigin }), {
  href: '/issues',
  label: 'Back to workspace',
  isBack: true,
  external: false
 });
 assert.deepEqual(resolveChangelogBack('app', { workspaceHref: '/organizations', siteOrigin }), {
  href: '/organizations',
  label: 'Back to workspace',
  isBack: true,
  external: false
 });
 assert.deepEqual(resolveChangelogBack('app', { workspaceHref: null, siteOrigin }), {
  href: '/login',
  label: 'Back to sign in',
  isBack: true,
  external: false
 });
 assert.equal(resolveChangelogHome('app', { workspaceHref: null, siteOrigin }), '/login');
 assert.equal(resolveChangelogHome('app', { workspaceHref: '/issues', siteOrigin }), '/issues');

 // Missing or untrusted ref keeps default behavior and never redirects externally.
 assert.deepEqual(resolveChangelogBack('https://evil.example', { workspaceHref: null, siteOrigin }), {
  href: '/login',
  label: 'Sign in',
  isBack: false,
  external: false
 });
 assert.deepEqual(resolveChangelogBack(null, { workspaceHref: '/issues', siteOrigin }), {
  href: '/issues',
  label: 'Back to workspace',
  isBack: true,
  external: false
 });
 assert.equal(resolveChangelogHome(null, { workspaceHref: null, siteOrigin }), siteOrigin);
});
