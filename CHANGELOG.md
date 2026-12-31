# Changelog

New features, improvements, and self-hosting updates for pindrop.

## [Unreleased]

## 2026-12-31 — Video review, chunked uploads, and proof linking

Review uploaded recordings with timestamped timeline pins, attach agent videos over MCP and the Issues API, and link page feedback directly to active proofs.

- Upload MP4, WebM, and MOV videos up to 100 MB each in **Proofs**, **Request review**, and **Upload revision**, or attach up to 10 captioned recordings to an issue with inline playback and HTTP Range streaming. Coding agents can upload local videos directly from disk via MCP `prepare_video_upload` (keeping raw bytes out of chat context, with optional auto-attach), `attach_issue_video`, and `create_issue`, while the **Issues API** adds `POST /api/v1/videos`, `POST /api/v1/issues/:id/videos`, and `GET /api/v1/issues/:id/videos/:fileId`.
- Review videos in a custom file viewer player with timeline markers, hover previews, scrubbing, playback speed controls (`0.5×`–`2×`), keyboard shortcuts, and fullscreen. Select **Add note** (or **Mark timestamp** in review guides) to pin feedback to the current timestamp, click any timeline pin to open its thread, or select a thread’s timestamp badge to jump to that moment.
- Browser uploads over 4 MiB now split automatically into retryable 5 MiB chunks streamed directly into Cloudflare R2 multipart storage or MongoDB GridFS, alongside 5-minute post-upload processing and R2 timeouts for large files and videos. Self-hosters running `node build` receive a clear `BODY_SIZE_LIMIT` error (`SERVER_BODY_LIMIT`) when the server’s request size limit is set too low, with `BODY_SIZE_LIMIT=105000000` documented in `.env.example`.
- Opening a website page from **Proofs** or a review link now carries a signed proof context into the website widget so feedback attaches privately to that active proof, while attributing matching reviewer emails directly to active organization members without an **Email unverified** label. Unlinked issues on a proof’s URLs or file revisions also appear under **Related issues**, where members can attach them with **Link to proof**.
- Toggle Markdown task-list checkboxes (`- [ ]` / `- [x]`) inline on issue pages and in the file viewer: workspace members can check off tasks in issue descriptions, and comment authors can update tasks in their own comments without opening an editor.
- Updated the website widget launcher to a compact icon-only side tab featuring the Pindrop **P** logo.
- Default avatars for members and guests without a photo now use varied colors from the brand preset palette instead of sharing a single workspace accent, keeping contrast-adjusted initials easier to distinguish in threads.

## 2026-12-29 — Organization storage, Cloudflare R2, and brand colors

Inspect workspace storage across projects, move media to private object storage, and keep brand accents consistent throughout the app.

- Check organization-wide usage at `/storage` from **Storage** in the profile menu or **Organization settings → General**, separating **Files and screenshots** that count toward shared limits from **Other content** such as issues, proofs, comments, avatars, and branding.
- Organization admins can sort issues, proofs, and projects by size, creation date, or last activity. They can remove attachments, clean up unused files, and permanently delete records or an organization. Cleanup preserves files still used elsewhere and retries failed storage deletions.
- Self-hosters can store uploads, comment images, screenshots, avatars, logos, and favicons in a private Cloudflare R2 bucket. The migration tool verifies each file in R2 before removing its MongoDB or GridFS copy.
- The **Issues** navigation badge now counts unresolved issues matching your active URL filters or saved view instead of the unfiltered workspace total.
- Creating an issue with MCP `create_issue` now requires the affected `page` URL and guides agents on Markdown checklists and links, alongside improved task-list checkbox (`- [ ]`) and link rendering in issue descriptions.
- Member avatars without a photo and text links across the workspace now use your organization’s **App color** under **Organization settings → White-labeling**, automatically adjusted for contrast in light and dark themes.

## 2026-12-28 — Issues workspace, due dates, and agent handoffs

Standardized the workspace around **Issues**, with calendar deadlines and one-click MCP context for coding agents.

- Moved the workspace inbox to **Issues** at `/issues` and aligned terminology across **New issue**, **Projects → Visitor issues**, review emails, and the website widget’s **Issues** button, while redirecting legacy `/inbox` links and preserving filtered views and MCP issue URLs.
- Set a **Due date** when creating or editing an issue. Deadlines appear in **Issues** and on linked **Proofs**, and **Issue activity** logs changes. Both the **Issues API** and **MCP** let you set `dueDate` at creation and read it later. The API also lets you change or clear it.
- Share read-only issue context with coding agents via **Copy summary for agent** and **Preview summary**, copying the canonical issue URL and `get_issue` / `get_issue_screenshot` MCP instructions while marking issue content as untrusted data.
- Placed the issue description and page or file link above the screenshot preview, surfaced status, **Due date**, assignee, approval, and agent controls ahead of the discussion thread on mobile screens, and reserved stable scrollbar space to prevent layout shifts between pages.

## 2026-12-22 — 100 MB uploads, widget privacy, and MCP screenshots

Review larger uploaded images and PDFs, keep internal website discussions private by default in the visitor widget, and attach screenshots from connected MCP clients.

- Upload PNG, JPEG, GIF, WebP, and PDF files up to 100 MB each in **Proofs**, **Request review**, and **Upload revision**, backed by streamed MongoDB GridFS storage. Browser local file and folder connections (**Files**) have been removed in favor of uploaded files and revisions.
- The website widget now scopes public threads to the current site’s origin and lists only public widget submissions by default, keeping anonymous visitor reports separate from active proofs and rendering images in unverified comments as links. Admins can opt in to **Also publish all other open website issues and threads in the widget** under **Projects → Visitor issues**, while private proofs, review guides, and API submissions always stay hidden.
- Connect chat apps and editors through **Account settings → MCP access** to attach a PNG screenshot and pin coordinates when creating an issue over MCP, save updated screenshots on existing issues, and fetch earlier versions from the screenshot history.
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
