# Changelog

New features, improvements, and self-hosting updates for pindrop.

## [Unreleased]

## 2026-12-22 — MCP screenshots and self-hosting updates

Chat apps connected through **Account settings → MCP access** can now attach and update screenshots on issues, making it easier to file visual reports or record progress from an editor or assistant.

- Attach a PNG screenshot and pin coordinates when creating an issue over MCP, save updated screenshots on existing issues, and fetch earlier versions from the screenshot history.
- Separated the public marketing site from the open-source app. Opening `/` now goes straight to your inbox or `/login`. Self-hosters running a separate site can set `SITE_ORIGIN` to link the sign-in wordmark and footer legal links back to it.
- The Chrome extension is now maintained outside this repository. Set `CHROME_EXTENSION_IDS` in `.env` to allow trusted extensions to sign in and call your instance.

## 2026-12-20 — Local files, PDF review, and file revisions

You can now review images and PDFs stored on your computer or a shared drive without uploading them to the server.

- Connect local files or folders from **Files** or inside a proof. Reviewers with access to the same drive see the file locally while pindrop syncs pins and comments.
- Open uploaded and connected files, including multi-page PDFs, in a full-screen viewer with inline comment threads that expand in place.
- Add new versions of an upload or local file on a proof with **Add revision**. Browse feedback across every revision, jump to the revision where a thread started, or capture an updated screenshot for an earlier comment from a newer file.

## 2026-12-17 — Proofs and interactive website pins

Gather pages and files into a single review and let visitors or clients participate directly on the live page.

- Create **Proofs** to organize sets of web pages and files, send review links, and track linked issues in one place.
- Capture either the visible tab or a full-page screenshot from the redesigned website feedback widget in desktop Chrome.
- Show pinned issues directly on a live website from the widget, click any pin to read its thread, and post replies in place. Visitor email addresses are now optional by default.
- Upload and paste images directly inside comment and reply editors.

## 2026-12-15 — Screenshot comparison, approvals, and saved views

Track visual progress from the original report through final sign-off.

- Save new screenshots on an issue as fixes land and select **Compare** to drag a divider between earlier and later versions.
- List requested changes on feedback items and require approval from specific assignees before an issue is marked resolved.
- Save your preferred **All feedback** filters to your profile, format issue details with Markdown, tag widget submissions by deployment environment (such as `staging` or `production`), and configure organization session length.

## 2026-12-13 — Email digests, access requests, and guest mentions

More control over who can start an organization and how your team hears about activity.

- Choose live delivery, hourly digests, daily digests, or off for mentions, assignments, and new issues under **Account settings → Email notifications**, with organization defaults for admins.
- Visitors can request permission to create an organization at `/request-access`, and the site owner can approve or revoke requests under **Site settings → Access requests**.
- Type `@` in any comment editor to mention teammates or project guests by name or email, and step through busy inboxes 20 reports at a time.
- Added Postmark delivery for production email and an optional Cloudflare Tunnel service in Docker Compose.

## 2026-12-12 — Organizations, review guides, and MCP

Expanded pindrop from a single shared inbox into a multi-team workspace with external reviews and tool integrations.

- Scope projects, members, and sessions to organizations with admin roles, light and dark themes, and **White-labeling** for custom workspace names, accent colors, and logos.
- Send expiring or revocable review guides by email or link so clients can review websites and uploaded files without an account.
- Drag across rectangular page areas as well as point pins, write Markdown comments, edit or delete your replies, and see status and assignment changes in a threaded activity timeline.
- Automate triage and reporting through scoped **Issues API** keys and the built-in **MCP** server with OAuth and personal keys.

## 2026-11-29 — Initial feedback inbox

First release of pindrop: create projects, pin visual notes and screenshots to web pages, discuss fixes with your team, and assign one or more people to follow up.
