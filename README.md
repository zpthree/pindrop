# pindrop — visual feedback for teams

pindrop keeps website, image and PDF feedback in a private inbox for each organization. The SvelteKit portal and JSON API use MongoDB for durable storage. The website widget captures notes and optional screenshots. The public homepage and sign-in screen use the pindrop brand.

## Organizations and sign-in

Set `APP_ORIGIN` to the canonical HTTPS origin and configure MongoDB, mail and `AUTH_CODE_SECRET` as described below. `ALLOWED_EMAIL_DOMAINS` permits sign-in and creating a new organization. Sharing a domain never enrolls new users in an existing team. An invitation or existing membership also permits sign-in, including for an address outside that list. Use `BOOTSTRAP_ADMIN_EMAIL` for the first administrator of the initial team. This exact address can claim the initial admin role once if the original team has no admin.

Each verified account belongs to one organization at a time. Choose **Sign in** at `/` and follow the magic link or enter the six-digit code. Members go directly to their organization. An account with no membership can accept an invitation or create its first team. A valid session resumes without another code.

Admins can open **Organization settings** from the profile menu or settings sidebar. **General** changes the organization name. **Members & invitations** manages the roster and roles. **White-labeling** controls the name, color, logo and favicon shown to that organization. The public homepage and sign-in page always use pindrop branding. To move an account to a different team, another admin must remove it first. For simultaneous access to two teams use separate email addresses.

### Onboard a church team

1. Have the church administrator sign in with an approved address that has no existing membership. Enter **Grace Church** and choose **Create organization**. The creator becomes its admin. If necessary, configure the church’s domain for sign-in first. This gives no access to any existing organization.
2. Under **Projects**, create **Church website** with the exact site origin, for example `https://www.example.org`. Add any staging origin separately. Check the active organization before collecting feedback.
3. Open **Organization settings → Members & invitations** and invite teammates by exact email. Choose **Member** for volunteers who report, discuss, assign and resolve issues. Choose **Admin** for people who also manage the roster, projects, invitations, branding and API keys. Everyone on the team can see all of its projects. Keep unrelated sites in separate organizations.
4. The recipient signs in with the invited email and chooses **Join** within seven days. A forwarded email alone grants no access. Pending invitations can be revoked. If delivery fails, the invitation still appears when the intended recipient signs in. Revoke it and invite again to resend.
5. An admin can change another member’s role or remove them. Another admin must change your own access, so the team always retains an administrator. Removing membership cuts off portal access. Demotion and removal also revoke their API keys there. Revoke any shared review links separately in **Organization settings → Review guides**.
6. For public comments, enable visitor feedback on **Church website** and install its widget. Visitors can submit feedback without seeing the inbox.

### Upgrade an existing installation

Back up MongoDB and stop old application instances before starting the new version. Keep the existing database, domain list, bootstrap address and auth secret for the first startup. On first database access, the server tags legacy projects, reports, comments, notifications, uploads, invitations, sessions, devices and keys with the original organization. Existing IDs, feedback numbers, screenshot bytes, links and branding remain in place. Legacy admins and verified accounts from the previously allowed domains form the initial roster. Guest contacts and external reviewers do not receive portal membership. Review the roster and invite any missing teammates. Set the team name in **Organization settings → General**.

If upgrading from a version that supported several teams per account, check for duplicate memberships first. Run this in mongosh against the app database.

```js
db.organizations.aggregate([
  { $unwind: '$members' },
  { $match: { 'members.expiresAt': { $exists: false } } },
  { $group: { _id: '$members.email', teams: { $addToSet: '$name' }, count: { $sum: 1 } } },
  { $match: { count: { $gt: 1 } } }
])
```

Use the previous version to resolve any duplicates before upgrading. Give each organization a dedicated admin before removing extra memberships. The unique index prevents simultaneous joins or creations from giving one account two memberships. If conflicting records remain, initialization stops and leaves the rosters intact.

The upgrade is resumable on standalone MongoDB. It only fills missing organization IDs and publishes the initial roster once. Repeated starts preserve role changes, removals and new teams. Avoid running older versions against upgraded data as they cannot enforce organization boundaries.

## Local development

Node 20.19+ (or Node 22.12+) and npm are required. No Docker or installed MongoDB is needed for the development fallback. The first fallback run downloads a real mongod binary; it is not an in-memory JavaScript repository.

```sh
npm ci
cp .env.example .env
chmod 600 .env
```

For a **local development instance only**, edit `.env` to contain:

```dotenv
APP_ENV=development
MAILPIT_API_URL=
APP_ORIGIN=http://localhost:5173
ALLOWED_EMAIL_DOMAINS=example.test
BOOTSTRAP_ADMIN_EMAIL=admin@example.test
PRIVATE_DEV_SETUP=true
DEV_FILE_MAIL=true
```

These values are for isolated development. Use a private address and real mail configuration for your deployment.

Before starting the preview, [generate a private authentication secret](#email-code-authentication-setup-and-focused-verification).

If you run the dev server behind a reverse proxy or custom hostname, set `APP_ORIGIN` to that origin and add its hostname to `VITE_ALLOWED_HOSTS` (and the full origin to `PREVIEW_ALLOWED_ORIGINS` when using `npm run preview:setup`). An exported `APP_ORIGIN` takes precedence over the file. Check that the address printed at startup matches the address in the browser, including scheme and port.

```sh
npm run preview:setup
```

This foreground supervisor runs real mongod bound to loopback with persistent WiredTiger files in `.data/mongo`, then Vite on port 5173. It preserves the database on shutdown. Stop the supervisor gracefully with SIGTERM/SIGINT and do not start multiple supervisors against the same database directory. To use an existing Mongo service instead, explicitly set `MONGODB_URI`; the fallback is skipped. `npm run dev` starts just Vite and requires that URI. Vite reads the listed private application settings from `.env`; none are exported to client bundles.

At the portal, request a sign-in email for `admin@example.test`. The development mail is a mode-0600 JSON file in mode-0700 `.private-mail/`, containing the single-use `link` and six-digit `code`. Enter the code in the portal, or follow the link. Open that file privately in your editor and use its `link` value in your browser. Do not paste links into logs, tickets, or shared terminals. This is an explicit mail sink, not an authentication bypass: both credentials expire in 15 minutes and redeem one atomic Mongo challenge. Codes are HMAC-hashed with the private pepper; links and sessions are SHA-256 hashed. Either credential invalidates both. Resend replaces the current challenge, and five incorrect code attempts lock both credentials. Old outstanding links remain supported. File delivery requires `APP_ENV=development`, empty `MAILPIT_API_URL`, and **all three**: `NODE_ENV=development`, `PRIVATE_DEV_SETUP=true`, and `DEV_FILE_MAIL=true`. The preview script sets the first; production rejects the file sink even if the flags are accidentally carried over.

Create a project with exact origins such as `https://example.test` and `http://localhost:3000`. Paths, queries, fragments, wildcards, credentials, and non-HTTP(S) schemes are rejected. A project may have up to 20 origins. Use **New feedback** to report a URL, reload to verify persistence, and open the report to comment, assign, or change status. Search, project, status, assignee, and environment filters combine. Canonical page identity normalizes URL serialization and removes only the fragment: query values and query order remain significant.

## Project members and comments

In **Projects → Manage members**, admins can save up to 100 member email addresses. Manage access to the workspace separately under **Organization settings → Members & invitations**.

Set your name and username in **Settings → Profile**. Type `@` in a comment and select a participant to mention them.

Pins use a unique CSS selector and normalized element-relative offsets. New selectors prefer unique IDs and semantic attributes, then paths scoped to a stable ancestor. A tag/text signature checks the target and can recover existing pins after a structural change when exactly one visible element has matching text (ignoring whitespace differences). Ambiguous, missing, and changed-text anchors remain unanchored; text-free elements require their original selector. Pins disappear after page identity changes until activation/refresh. Dynamic content can invalidate anchors. Shadow DOM elements, cross-origin frames, closed browser pages, and full-page scrolling screenshots are outside this MVP. Screenshots capture only the visible viewport and are limited to 2 MiB PNG; an oversized capture fails explicitly rather than silently dropping the image. Avoid capturing sensitive content.

## Checks and acceptance

```sh
npm test                 # behavioral tests, including real MongoDB integration
npm run check            # Svelte + TypeScript diagnostics
npm run build            # production portal
npm run test:http        # isolated real-Mongo HTTP acceptance; port 5174 must be free
```

The HTTP script starts its own app and real mongod, uses an isolated database, privately consumes a file-mail link without printing credentials, restarts the app to test durable sessions/reports, verifies exact screenshot byte readback, and checks CSRF protection and rejects unsupported clients. It drops its isolated database and deletes its own mail file afterward. It never sends external email. First runs need network access for the mongod binary. Unit/integration tests use independent ephemeral real mongod processes; development data remains in `.data/mongo`.

See [actual RED/GREEN evidence](docs/acceptance.md). Parent review should independently run check, build, and all tests; no claim of browser installation, visual browser testing, or SMTP delivery is made.

## Production setup and blockers

`Dockerfile` builds the Node adapter and runs as the unprivileged `node` user with `NODE_ENV=production`. `compose.yaml` puts MongoDB on an internal network with a persistent volume and **no published Mongo port**. The portal binds only loopback port 3000 on the host; supply an HTTPS reverse proxy and canonical `APP_ORIGIN`/`ORIGIN`. Compose requires explicit domain allowlist, bootstrap email, SMTP host and sender. Set `BODY_SIZE_LIMIT=11000000` for other adapter-node deployments. Do not use the dev fallback or file sink in production.

Configure Nodemailer with `SMTP_HOST`, `SMTP_PORT` (587 default), `SMTP_SECURE=true` for implicit TLS (usually port 465), optional `SMTP_USER`/`SMTP_PASSWORD`, and `MAIL_FROM`. Non-implicit TLS requires STARTTLS. No real SMTP was configured or used during implementation. Mount secrets through your deployment's secret mechanism and restrict infrastructure access. Production operation is blocked until real company identity/domain, SMTP delivery, TLS/reverse-proxy trust, private access policy, backups/restore, and operational monitoring are established. Mongo is network-isolated in the supplied compose; add authentication/TLS for your deployment's infrastructure threat model.

## Security and honest MVP limits

- API failures return JSON 401/403, not login redirects. Cookie mutations require the exact canonical Origin. Cookies are HttpOnly, SameSite=Lax, Secure in production (and HTTPS preview). Sessions expire after seven days; logout deletes the hashed session.
- Authentication/rate-limit/device/session/link/project/report/comment/screenshot data lives in MongoDB. Rate limits are database-backed; login is bounded by client address and email. The configured mail transport handles login and review messages.
- Server inputs are bounded, roles are checked, statuses are enumerated, assignees must exist, and screenshot bytes are embedded atomically with their report. JSON requests have a 2.9 MB streamed body cap. File reviews allow uploads of up to 10 MiB each. PNG signature/size are checked; there is no image transcoding or malware scanning pipeline.
- The inbox shows 50 reports per page and conversations show up to 300 comments per page, starting with the most recent. The directory lists up to 500 visitor contacts per organization. Membership and pending invitations share a single MongoDB document per organization. There is no total storage quota or automatic cleanup of old uploads.
- Pin signatures are conservative heuristics, not permanent DOM identity. Identical replacement elements cannot always be distinguished. Page query strings may contain sensitive information; operators should define a capture policy before production.
- Modal keyboard focus trapping and richer accessibility testing remain follow-up work.
- Generated artifacts, local configuration, private mail, binaries, and databases are ignored via `.gitignore`.

## Staging email capture (Mailpit)

Domain matching is exact, not wildcard/subdomain matching. For staging environments that should never send external email, configure Mailpit capture:

```dotenv
APP_ENV=staging
ALLOWED_EMAIL_DOMAINS=example.com
MAILPIT_API_URL=http://mailpit:8025
DEV_FILE_MAIL=false
```

Staging always sends all application mail through the Mailpit HTTP Send API, tagged `field-notes-staging`, including in a staging production-Node build. Missing or unreachable Mailpit throws; there is no SMTP or file-mail fallback. Mailpit requires neither SMTP credentials nor a verified sender. The default capture-only sender is `pindrop <staging@example.test>` when `MAIL_FROM` is unset.

`APP_ENV` describes the deployment environment independently of `NODE_ENV`. Production defaults to `APP_ENV=production`, retains configured TLS SMTP, and rejects a configured Mailpit endpoint rather than quietly sending somewhere unexpected. An invalid `APP_ENV` also fails closed.

Compose passes `APP_ENV` and `MAILPIT_API_URL` through; any staging container must have a network route to its Mailpit service.

## Email code authentication setup and focused verification

Set `AUTH_CODE_SECRET` to an independently generated private value of at least 32 bytes before starting the preview or requesting login emails. Generate it once into the mode-0600 `.env` without printing it (after copying `.env.example`):

```sh
node --input-type=module -e 'import fs from "node:fs"; import {randomBytes} from "node:crypto"; const p=".env", s=fs.readFileSync(p,"utf8"); if(!/^AUTH_CODE_SECRET=.+$/m.test(s)) fs.writeFileSync(p,s.replace(/^AUTH_CODE_SECRET=.*\n?/m,"").trimEnd()+"\nAUTH_CODE_SECRET="+randomBytes(48).toString("base64url")+"\n"); fs.chmodSync(p,0o600);'
```

Keep the pepper private and stable across application instances. Rotation invalidates existing codes; magic links retain their existing hash verification. Compose passes this setting through and Vite's named environment loader keeps it server-side. Never use a `VITE_` prefix. The current preview's staging mail configuration is retained; fixture scripts explicitly override mail mode and use synthetic peppers and isolated real Mongo.

`POST /api/auth/request` accepts a work email and returns only `{ok:true}`. `POST /api/auth/code` accepts `{email,code}`; `/api/auth/consume` retains `{token}`. Invalid/expired credentials return HTTP 401 with `code: "INVALID_LOGIN"` and a generic message. Redemption has persistent limits of 30 requests per IP and 10 code attempts per normalized email per 15-minute bucket, including unknown emails, in addition to the five-attempt challenge lock. Successful login uses the existing HttpOnly, SameSite=Lax cookie (Secure under HTTPS or production). No portal auth goes into localStorage.

Focused verification commands:

```sh
node_modules/.bin/tsx --test --test-concurrency=1 tests/auth.test.ts tests/auth-code.test.ts tests/auth-code-api.test.ts tests/text-controls.test.ts tests/mongo.test.ts tests/mailpit.test.ts
PORTAL_ONLY=true xvfb-run -a node scripts/browser-acceptance.mjs
```

The browser command preserves magic-link login, signs out, requests a fresh email, and signs in using the code. It checks rendered text controls and captures authenticated desktop/390px screenshots only after the code field is gone, plus an empty code-entry form (never the actual code).

## Feedback from website visitors

In **Projects**, an admin can enable **Allow feedback from anyone on the website** and copy the generated embed code into that website’s HTML. Existing projects keep visitor access off until enabled. The widget mounts only on the project’s exact approved origins and opens a small feedback form in an isolated iframe. Visitors enter an email address and a summary. Name and details are optional. The form remembers the email and name in the browser for the same project and website when browser storage is available. Their current page URL is included automatically, and submissions appear in the team inbox with a visitor identity. Visitors can use **Pin feedback** to attach a location to their feedback. In desktop Chrome, **Capture & submit** asks visitors to share the current tab, then attaches its visible viewport and pin to the report. Visitors can also send feedback without an image.

Public visitor access is submission-only: it does not reveal the inbox, comments, team directory, screenshots, or admin settings. Visitor contact details are stored per organization and kept separate from verified accounts. Visitors cannot be assigned reports or suggested as email mentions. The server rechecks the setting and exact page origin on every submission, limits submissions per IP and project, and stops accepting submissions immediately when disabled. Existing email-code invitations and administrator sign-in remain available and unchanged.

The widget script and feedback form must be reachable by website visitors. Any private reverse-proxy or hosting login will still gate these resources regardless of the application’s no-sign-in mode. Website CSP must allow this app’s origin for scripts and frames.


## Screenshot pin overlays

Website captures save a clean viewport image plus a separate normalized `screenshotPin` position. This is independent of the element-relative page pin. The dashboard renders an HTML/CSS marker that scales with the displayed image, pulses briefly on opening, and can be highlighted again with **Locate pin**. **Pin color** saves a viewing preference in this browser; reduced-motion preferences disable the pulse.

Screenshot pin positions are set during capture and cannot be placed or moved in the dashboard. Older screenshots without separate coordinates display as saved, including any marker already baked into the image.

## Page review requests

Admins can select **Request review** in the feedback top bar or a project card. Add up to 20 page URLs from that project's approved websites, up to 20 recipient email addresses, and optional review notes. Choose how long the guide stays available (1, 3, 7, or 28 days). The default is 3 days. Preview the email before sending. Each recipient receives a separate email with a personalized guide link. The link includes their email address and fills in the editable email field on feedback forms opened from the guide. External website URLs stay unchanged. When you copy a guide link for multiple reviewers, it omits the email address.

Website and local file URLs require visitor feedback to be enabled for the project. Disabling visitor feedback stops website submissions through existing visitor guides. Uploaded images and PDFs can be reviewed on any project. Reviewers do not get inbox access. Admins can revoke links in **Organization settings → Review guides**. Delivery results distinguish sent email, preview capture, and failures. You can also copy the guide link manually.

## Appearance

In **Settings → Appearance**, choose **Light**, **Dark**, or **Auto**. Auto follows your operating system. Preferences are saved locally and shared across app tabs. Screenshots retain their original colors.

## Searchable dropdowns

Select fields use a shared searchable dropdown in the app. Arrow keys move through options; Enter selects, Escape closes, and Tab continues through the form. Menus open above scrolling panels, support empty results, and retain native form values and required-field validation underneath. Mobile and touch inputs, textareas, and dropdown search fields use at least 16px text to prevent focus zoom while leaving pinch zoom enabled.

## Dashboard routes

The dashboard uses SvelteKit route pages and a shared authenticated layout:

- `/inbox` — feedback list, with `projectId`, `status`, `assigneeId`, `q`, and `environment` filters in the query string.
- `/inbox/[id]` — a selected report beside that same list. Detail links and Close preserve the current filters.
- `/projects` — project table and visitor-feedback settings.
- `/settings/profile` — personal profile details (`/settings` redirects here).
- `/settings/appearance` — light, dark, and automatic theme preferences.
- `/settings/organization`, `/settings/organization/members` and `/settings/white-labeling` — organization name, team access and branding for admins.
- `/settings/account` redirects to `/settings/api-access`.
- `/settings/api-access` — scoped API keys and the `/api/v1` reference (`/api-access` redirects here).
- `/settings/mcp-access` — chat setup, connected apps and personal MCP keys.
- `/settings/reviews` — shared review guides and revocation for admins.
- `/login` — sign-in, with a validated local `next` destination for protected deep links.

The root shows the public pindrop homepage. Existing `/?login=...` email links still work. Navigation uses real links, so refresh, browser history, copied URLs, and opening a report in a new tab preserve the destination. Page loaders render initial data on the server and mutations invalidate only the relevant data. Public review guides use `/join/[token]` and visitor feedback uses `/feedback/[id]`.

## Upload images and PDFs for review

In **Request review**, choose a project and select **Add files**. Each image or PDF gets its own row. Edit **Display name** to label it for this review, or keep the original filename. The email preview, review guide, and file review page use the display name. Downloads keep the original filename. PNG, JPEG, GIF, WebP, and PDF files up to 10 MB each are stored with the project in MongoDB. A review can include up to 20 files and page URLs combined. Send the review request to create the review guide. Uploaded files do not need to match the project’s website origins.

Select a file name in the guide to view the image or PDF alongside a feedback form. Anyone holding the guide can review its files without signing in until the invitation expires or is revoked. Workspace users can also open file links from inbox feedback. Submitted feedback uses the file’s stable URL and appears in the inbox; review tokens are not stored in feedback URLs. Include PDF page numbers in the feedback details.

Files are private to workspace users before they are included in a review. Removing a file from the request excludes it from that guide; it does not delete the stored upload. Adapter-node deployments need `BODY_SIZE_LIMIT=11000000` (already set in Compose).

Usernames are case-insensitive and use 3–32 letters, numbers, or underscores, starting with a letter. Existing accounts receive a unique default username; names remain blank until supplied by the user. Mention suggestions search usernames and names. Saved tags retain their original user identity when a username changes; older email tags remain linked and display a username when available.

## Connect a chat to pindrop with MCP

Open **Account settings → MCP access** in pindrop and choose your app. For Claude, Codex or Google Gemini, select **Copy link** and follow the steps to sign in through your browser. You won’t need a terminal, a configuration file or an API key.

### Add pindrop to your chat app

- **Claude** — Open [Connectors](https://claude.ai/customize/connectors) and choose **Add → Custom → Web**. Name the connector pindrop, paste the link, and choose **Sign in now**. Select **Register automatically** if prompted. [Claude’s connector guide](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities) covers account settings.
- **Codex** — In the desktop app, open **Settings → MCP servers → Add server**. Name the server pindrop, choose **Streamable HTTP**, and paste the link. Save, restart and select **Authenticate**. See [OpenAI’s setup guide](https://developers.openai.com/codex/mcp/).
- **Google Gemini** — On a computer, open [Connected Apps](https://gemini.google.com/apps). Under **Custom apps**, paste the link and choose **Next**. After signing in, type `@` and select pindrop in a [Gemini 4 Neon](https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-neon/) chat. If Custom apps is missing, check [Google’s account and region requirements](https://support.google.com/gemini/answer/17209137).

Sign in with your own pindrop account and choose one project. Allow reading to investigate issues, comments and screenshots. Select **Create issues and post comments as you** to share summaries and replies. Check the app and return address, then select **Allow access**. Access lasts 30 days. Disconnect an app sooner under **Account settings → MCP access → Manage access**.

### Connect an app that asks for a key

1. In **Account settings → MCP access**, choose **Claude Code** or **T3 Code**. For Claude Desktop, Codex or another app, choose **Claude**, **Codex** or **Other** and select the personal key option. Name the key and choose a project. Read access is selected by default. Enable posting to share chat summaries and replies.
2. Select **Create MCP key**. Copy the setup for your app, or copy the key itself if your app asks for one. Then select **Done** to hide the key. No environment variables are required. The Claude Desktop file option uses Node.js and the third-party [mcp-remote bridge](https://github.com/punkpeye/mcp-remote). Claude’s browser sign-in above works without installing the bridge.
3. Keep the key and setup private. They can appear in clipboard history, local configuration files, terminal history or process arguments. pindrop only shows the key once. If you lose it or stop using the app, select **Revoke** under **Manage access**.

Each member can have up to 20 active personal keys per organization. They stay active until revoked. Removing a member or demoting an admin revokes their keys and connected apps for that organization.

### Use the connection

- “Summarize this chat as a pindrop issue. Include the reproduction steps, what we tried and the question we need the team to answer. Give me the link.”
- “Find the open checkout issue in pindrop. Read the discussion and screenshot, then suggest a fix and tests. Keep your answer here.” You can also use **Copy AI review prompt** on an issue. It copies a question and the inbox link without sending anything to a chat.
- “Post a short summary of the fix and test results as a comment on that issue.”

The assistant supplies the summary. pindrop has no background access to the chat. Review the summary before sharing it. Posts appear under the name of the person who connected the app. Anyone with access to that project can read the discussion.

### Technical reference for server operators

Hosted chat apps need to reach the pindrop deployment over HTTPS. SvelteKit serves Streamable HTTP directly at `/mcp` on the portal’s origin. The sign-in flow uses the portal’s existing origin and login settings. Integrations that already supply a scoped Issues API key can continue to use it. Admins manage those keys separately under **API access**.

The signed-in member can list active keys with `GET /api/mcp-keys`, create one with `POST /api/mcp-keys` (`name`, optional `projectId` and `scopes`), and revoke one with `DELETE /api/mcp-keys/:id`. Send JSON for both mutations, using `{}` for revocation. Creation returns `{ key, token }` once. The database stores the SHA-256 hash and a 12-character display prefix. Supply the `pdm_` token to `/mcp` using `Authorization: Bearer <token>` or `X-API-Key`. Personal MCP keys cannot access `/api/v1`.

| Permission | MCP tools |
| --- | --- |
| `issues:read` | `list_projects`, `search_issues`, `get_issue`, `get_issue_screenshot` |
| `issues:write` | `create_issue`, `add_comment` |

Search by title, project, status or page. Issue tools accept a 24-character ID or a pindrop inbox URL. The detail tool returns up to ten comments per call. Pass `nextCommentOffset` as `commentOffset` to read older replies. Images are fetched separately. For creation retries, reuse the same `idempotencyKey` per summary. Include `conversationUrl` only when the user wants to share the chat link.

The endpoint accepts one JSON-RPC message per POST, checks credentials and current membership on every request, and returns JSON without an SSE stream or MCP session. MCP has its own limit of 300 POST requests per IP per minute. OAuth uses public dynamic client registration, authorization codes with S256 PKCE, one-hour MCP-only access tokens and rotating refresh tokens. Route `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server` and `/oauth/*` to the same app. Portal cookies cannot call MCP tools.

Native clients exchange codes using form POSTs without an Origin header. The server hook enforces the form origin check for the app and permits this exception only for the URL-encoded token endpoint. Keep the hook and SvelteKit CSRF configuration together. To verify the production adapter with a temporary database, run `npm run build` followed by `MCP_TEST_BUILD=1 npx tsx --test tests/mcp.test.ts`.

## External Issues API (`/api/v1`)

Admins can open **API access** (`/api-access`) to create and revoke scoped API keys (`fnk_...`) for bringing feedback from external systems (support desks, forms, scripts, webhooks, bots, CI) into the portal as issues. Only a SHA-256 hash and display prefix are stored in MongoDB; plaintext keys are shown once on creation.

Keys are bound to the issuing organization and require the creator to remain an admin there. A key may cover a single project or the entire organization, with granular `issues:write` and `issues:read` permissions and optional expiration. Requests authenticate with `Authorization: Bearer <api-key>` or `X-API-Key: <api-key>`. Session cookies are never honored on `/api/v1/*`, so CORS preflight works cleanly without CSRF exposure.

Write-only keys receive the newly created issue on success. Duplicate submissions and updates return only `issue.id`, and new comments return only `comment.id` and `comment.issueId`. Add `issues:read` to receive the full records. Keys stop working if their creator loses the admin role.

## API endpoints

- `GET /api/v1` and `GET /api/v1/openapi.json` — discovery metadata and OpenAPI 3.1 schema.
- `GET /api/v1/me` — verify authentication and inspect key scope/expiry.
- `GET /api/v1/projects` — list accessible projects (`issues:read`).
- `POST /api/v1/issues` — create an issue (`issues:write`). Accepts `title`, optional `projectId` (automatic for project-scoped keys), optional `description`, `page`/`url` (defaults to the project’s first location), `environment` (defaults to `api`), `status`, `assigneeIds`/`assigneeEmails` (or single-assignee `assigneeId`/`assigneeEmail`), `reporter` (`{ email, name }`), `source`, `externalId` (or `Idempotency-Key` header for per-project deduplication), `externalUrl`, `metadata` (up to 20 flat key/value pairs), `pin`, `viewport`, `screenshot` (2 MiB PNG data URL), and `screenshotPin`.
- `GET /api/v1/issues` and `GET /api/v1/issues/:id` — list and inspect issues (`issues:read`). The detail response includes the newest 300 comments in chronological order. While `hasOlderComments` is true, increase `commentOffset` by `commentLimit` to fetch the next older group.
- `PATCH /api/v1/issues/:id` — update status or assignees (`issues:write`).
- `POST /api/v1/issues/:id/comments` — add a comment (`issues:write`).
- `GET /api/v1/issues/:id/screenshot` — download PNG screenshot bytes (`issues:read`).

## License

Released under the [MIT License](LICENSE).

## Organization verification

`npm test` covers migration, invitation and role enforcement, cross-organization access, the church example and public page isolation. `npm run test:http` exercises the existing HTTP flows across a restart. Run `node scripts/organizations-browser-check.mjs` with Playwright and Chromium installed to exercise the landing page, magic link, organization setup, admin settings, branding, logout and mobile invitation acceptance. Set `PLAYWRIGHT_PATH` to an external Playwright module entry point if needed. The organization tests launch a separate MongoDB and local mail capture fixture.
