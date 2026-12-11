# Field Notes — internal visual feedback MVP

SvelteKit / TypeScript portal and JSON API, Svelte / TypeScript Chrome MV3 popup, and real MongoDB for all durable application data, including bounded PNG screenshot bytes. One internal workspace; all admitted members can access all projects. Admins create projects; members report, comment, change status, and assign members. Reporter identity is immutable and separate from assignee.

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

These synthetic values do not identify a real user. Never configure them on a publicly accessible instance. Admin rights are assigned only to the exact configured bootstrap email on its initial user creation; the first user is not automatically admin. If that account already exists as a member, changing the environment does not silently elevate it.

Before starting the preview, [generate a private authentication secret](#email-code-authentication-setup-and-focused-verification).

If you run the dev server behind a reverse proxy or custom hostname, set `APP_ORIGIN` to that origin and add its hostname to `VITE_ALLOWED_HOSTS` (and the full origin to `PREVIEW_ALLOWED_ORIGINS` when using `npm run preview:setup`). An exported `APP_ORIGIN` takes precedence over the file. Check that the address printed at startup matches the address in the browser, including scheme and port.

```sh
npm run preview:setup
```

This foreground supervisor runs real mongod bound to loopback with persistent WiredTiger files in `.data/mongo`, then Vite on port 5173. It preserves the database on shutdown. Stop the supervisor gracefully with SIGTERM/SIGINT and do not start multiple supervisors against the same database directory. To use an existing Mongo service instead, explicitly set `MONGODB_URI`; the fallback is skipped. `npm run dev` starts just Vite and requires that URI. Vite reads the listed private application settings from `.env`; none are exported to client bundles.

At the portal, request a sign-in email for `admin@example.test`. The development mail is a mode-0600 JSON file in mode-0700 `.private-mail/`, containing the single-use `link` and six-digit `code`. Enter the code in the portal, or follow the link. Open that file privately in your editor and use its `link` value in your browser. Do not paste links into logs, tickets, or shared terminals. This is an explicit mail sink, not an authentication bypass: both credentials expire in 15 minutes and redeem one atomic Mongo challenge. Codes are HMAC-hashed with the private pepper; links and sessions are SHA-256 hashed. Either credential invalidates both. Resend replaces the current challenge, and five incorrect code attempts lock both credentials. Old outstanding links remain supported. File delivery requires `APP_ENV=development`, empty `MAILPIT_API_URL`, and **all three**: `NODE_ENV=development`, `PRIVATE_DEV_SETUP=true`, and `DEV_FILE_MAIL=true`. The preview script sets the first; production rejects the file sink even if the flags are accidentally carried over.

Create a project with exact origins such as `https://example.test` and `http://localhost:3000`. Paths, queries, fragments, wildcards, credentials, and non-HTTP(S) schemes are rejected. A project may have up to 20 origins. Use **New feedback** to report a URL, reload to verify persistence, and open the report to comment, assign, or change status. Search, project, status, assignee, and environment filters combine. Canonical page identity normalizes URL serialization and removes only the fragment: query values and query order remain significant.

## Chrome extension: invitations and sign-in

Signed-in workspace members can open **Browser devices → Sign in to the extension**, choose a project, and generate a code for their own account. Enter the displayed email and code in the extension. No invitation or additional email is needed. The code expires after 15 minutes and works once; browser access lasts seven days and can be revoked from Browser devices. The extension's **Sign in using application** button opens this page (and the application login when needed). External reviewers can continue using invitation email codes.

Run `npm run build:extension` to build `extension/dist` and the downloadable `static/field-notes-extension.zip`. The manifest contains a public key so unpacked installs have the same ID on every machine; the server allows that bundled ID. `EXTENSION_ORIGINS` allows additional explicit extension IDs, such as a separately published Web Store build. Keep the manifest key when updating the preview.

In **Projects → Manage members**, admins can save up to 100 exact member email addresses. Membership grants extension access to that project while the user has a valid sign-in, appears on user profiles, and makes existing users available for mentions. Use **Save and create sign-in link** for people who need to sign in; copy and share the generated link (no email is sent automatically). Removing a member removes this grant; workspace access and separately active invitations remain in effect.

In **Browser devices**, admins choose a project, approved email addresses and/or exact domains, and a duration (1 hour, 24 hours by default, 3 days, or 7 days). Copy the generated link immediately; only its hash is stored. `/join/[token]` provides download/install instructions, an email-code request form, and usage instructions. Forwarding a link does not bypass the email approvals. Domains do not include subdomains.

Each approved recipient receives an eight-digit, single-use code by email and enters their own email and code in the extension. Codes are HMAC-hashed; five wrong attempts lock a challenge. A resend replaces that email's earlier extension code, including codes for another invitation. Invitation, code, and browser access share the expiry measured from invitation creation. Revoking an invitation immediately disables all access it issued. Expired/revoked links return 410. Old shared pairing tokens/devices must sign in again. Portal email codes remain separate and expire in 15 minutes.

Recipients become members and never inherit the inviter's admin identity. Workspace email domains can access all projects, as in the portal. Additional exact accounts may be configured in comma-separated `EXTENSION_WORKSPACE_EMAILS` for extension-only access to all projects; this does not enable portal sign-in or grant admin rights. Other external reviewers can access their pairing project, projects listing their email as a member, and projects with a current invitation approving their email or exact domain. Access is rechecked on every request. File feedback automatically selects the matching accessible project: exact file entries take priority over folders, then the most specific folder wins. Equally specific matches require a project choice. The PDF viewer stays bound to that selection. The original pairing invitation and device still control sign-in expiry and revocation. Extension credentials cannot become portal sessions. Device tokens remain in trusted extension storage and are hashed in MongoDB. A revoked/expired device is returned to sign-in. Extension requests may include hosting-service cookies for private preview access, but API authentication requires the scoped bearer token.

The extension defaults to `APP_ORIGIN` at build time. Rebuild after changing it. Install from the invitation page or load `extension/dist` in Chrome Developer mode, then open the toolbar icon on any HTTP(S) website. Chrome asks for the portal host permission. The sidebar tab and pin visibility toggle work independently; Ctrl+Shift+Y (Mac Command+Shift+Y) starts a pin. Sidebar feedback groups all pages on the current website.

For public distribution, publish the extension in the Chrome Web Store and set `EXTENSION_INSTALL_URL` to its `https://chromewebstore.google.com/…` listing. Otherwise invitations accurately show the preview download and Developer mode instructions. The portal must be accessible to recipients. Staging sends codes to Mailpit, **not recipients' inboxes**; configure production SMTP for external use.

Comments support @username mentions. Set your first name, last name, and unique username in app or extension Settings. Type `@` and select a participant suggestion in the dashboard or extension. Suggestions include existing users with portal access or a live invitation for this project. Server validation stores only eligible identities as mentions. Mentions are displayed in the conversation; this does not send notification emails.

Each tab keeps its activation-time project, page and environment in trusted extension session storage. Changing environments in another tab does not relabel an existing overlay. Pairing changes invalidate old contexts. Capture is discarded if tab/window activation changes during capture, including switching away and back. After a browser restart, re-activate manually or enable Active by default in Settings.

Pins use a unique CSS selector and normalized element-relative offsets. New selectors prefer unique IDs and semantic attributes, then paths scoped to a stable ancestor. A tag/text signature checks the target and can recover existing pins after a structural change when exactly one visible element has matching text (ignoring whitespace differences). Ambiguous, missing, and changed-text anchors remain unanchored; text-free elements require their original selector. Pins disappear after page identity changes until activation/refresh. Dynamic content can invalidate anchors. Shadow DOM elements, cross-origin frames, closed browser pages, and full-page scrolling screenshots are outside this MVP. Screenshots capture only the visible viewport and are limited to 2 MiB PNG; an oversized capture fails explicitly rather than silently dropping the image. Avoid capturing sensitive content.

## Checks and acceptance

```sh
npm test                 # behavioral tests, including real MongoDB integration
npm run check            # Svelte + TypeScript diagnostics
npm run build            # production portal + load-unpacked extension
npm run test:http        # isolated real-Mongo HTTP acceptance; port 5174 must be free
```

The HTTP script starts its own app and real mongod, uses an isolated database, privately consumes a file-mail link without printing credentials, restarts the app to test durable sessions/reports, verifies exact screenshot byte readback, and exercises CSRF/CORS/device scope/revocation. It drops its isolated database and deletes its own mail file afterward. It never sends external email. First runs need network access for the mongod binary. Unit/integration tests use independent ephemeral real mongod processes; development data remains in `.data/mongo`.

See [actual RED/GREEN evidence](docs/acceptance.md). Parent review should independently run check, build, and all tests; no claim of browser installation, visual browser testing, or SMTP delivery is made.

## Production setup and blockers

`Dockerfile` builds the Node adapter and runs as the unprivileged `node` user with `NODE_ENV=production`. `compose.yaml` puts MongoDB on an internal network with a persistent volume and **no published Mongo port**. The portal binds only loopback port 3000 on the host; supply an HTTPS reverse proxy and canonical `APP_ORIGIN`/`ORIGIN`. Compose requires explicit domain allowlist, bootstrap email, SMTP host and sender. Set `BODY_SIZE_LIMIT=11000000` for other adapter-node deployments. Do not use the dev fallback or file sink in production.

Configure Nodemailer with `SMTP_HOST`, `SMTP_PORT` (587 default), `SMTP_SECURE=true` for implicit TLS (usually port 465), optional `SMTP_USER`/`SMTP_PASSWORD`, and `MAIL_FROM`. Non-implicit TLS requires STARTTLS. No real SMTP was configured or used during implementation. Mount secrets through your deployment's secret mechanism and restrict infrastructure access. Production operation is blocked until real company identity/domain, SMTP delivery, TLS/reverse-proxy trust, private access policy, backups/restore, and operational monitoring are established. Mongo is network-isolated in the supplied compose; add authentication/TLS for your deployment's infrastructure threat model.

## Security and honest MVP limits

- API failures return JSON 401/403, not login redirects. Cookie mutations require the exact canonical Origin. Cookies are HttpOnly, SameSite=Lax, Secure in production (and HTTPS preview). Sessions expire after seven days; logout deletes the hashed session.
- Authentication/rate-limit/device/session/link/project/report/comment/screenshot data lives in MongoDB. Rate limits are database-backed; login is bounded by client address and email. The configured mail transport handles login and review messages.
- Server inputs are bounded, roles are checked, statuses are enumerated, assignees must exist, and screenshot bytes are embedded atomically with their report. JSON requests have a 2.9 MB streamed body cap. File reviews allow uploads of up to 10 MiB each. PNG signature/size are checked; there is no image transcoding or malware scanning pipeline.
- Single workspace only. The inbox shows 50 reports per page and conversations show up to 300 comments per page, starting with the most recent. The user directory is limited to 500 users. There is no total storage quota or automatic cleanup of old uploads.
- Pin signatures are conservative heuristics, not permanent DOM identity. Identical replacement elements cannot always be distinguished. Page query strings may contain sensitive information; operators should define a capture policy before production.
- Modal keyboard focus trapping and richer accessibility testing remain follow-up work. Extension permission prompts and real page interactions need manual Chrome acceptance. Automatic activation is opt-in through extension Settings and available on all HTTP(S) websites with granted Chrome host access. With it disabled, newly opened sites require toolbar activation.
- Generated artifacts, local configuration, private mail, binaries, and databases are ignored via `.gitignore`.

Extension requests include an explicit `X-Fieldnote-Extension` identity hint for privileged Chrome fetches that omit Origin. This hint is not authentication: configured identity plus a scoped bearer (or single-use pairing secret) is still required, and cookies are ignored on that path. An untrusted supplied Origin is never overridden by the hint.

## Staging email capture (Mailpit)

Domain matching is exact, not wildcard/subdomain matching. For staging environments that should never send external email, configure Mailpit capture:

```dotenv
APP_ENV=staging
ALLOWED_EMAIL_DOMAINS=example.com
MAILPIT_API_URL=http://mailpit:8025
DEV_FILE_MAIL=false
```

Staging always sends all application mail through the Mailpit HTTP Send API, tagged `field-notes-staging`, including in a staging production-Node build. Missing or unreachable Mailpit throws; there is no SMTP or file-mail fallback. Mailpit requires neither SMTP credentials nor a verified sender. The default capture-only sender is `Field Notes <staging@example.test>` when `MAIL_FROM` is unset.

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

The browser command preserves magic-link login, signs out, requests a fresh email, and signs in using the code. It checks rendered text controls and captures authenticated desktop/390px screenshots only after the code field is gone, plus an empty code-entry form (never the actual code). Portal-only mode explicitly skips extension scenarios; it does not claim the blocked real-toolbar flow passed.


## Extension settings

Open **Settings** from the feedback sidebar or the extension’s **Options** menu. **Active by default** starts off. Enable it and save to grant Chrome access to all HTTP(S) websites. The feedback tab then returns when a site is reopened or the browser restarts; new activations start with the sidebar collapsed. Disabling it prevents automatic activation of newly opened sites while leaving already active tabs usable. Preferences are local to this browser, bound to the portal/project, and reset on a new sign-in. Revoked or expired project access still prevents activation.

**Pinning shortcut** shows the currently assigned command. **Change shortcut** opens Chrome’s native extension shortcut editor; returning to Settings refreshes the displayed assignment. Automatic site access does not itself grant Chrome’s temporary screenshot permission: use the pinning shortcut or invoke the extension toolbar before capturing a screenshot.


## Feedback from website visitors

In **Projects**, an admin can enable **Allow feedback from anyone on the website** and copy the generated embed code into that website’s HTML. Existing projects keep visitor access off until enabled. The widget mounts only on the project’s exact approved origins and opens a small feedback form in an isolated iframe. Visitors enter an email address and a summary. Name and details are optional. The form remembers the email and name in the browser for the same project and website when browser storage is available. Their current page URL is included automatically, and submissions appear in the team inbox with a visitor identity. Visitors can use **Pin feedback** to attach a location to their feedback. In desktop Chrome, **Capture & submit** asks visitors to share the current tab, then attaches its visible viewport and pin to the report. Visitors can also send feedback without an image.

Public visitor access is submission-only: it does not reveal the inbox, comments, team directory, screenshots, or admin settings. Visitors supply their own contact details, which are visible to the team. Visitors cannot be assigned reports or suggested as email mentions. The server rechecks the setting and exact page origin on every submission, limits submissions per IP and project, and stops accepting submissions immediately when disabled. Existing email-code invitations and administrator sign-in remain available and unchanged.

The widget script and feedback form must be reachable by website visitors. Any private reverse-proxy or hosting login will still gate these resources regardless of the application’s no-sign-in mode. Website CSP must allow this app’s origin for scripts and frames.


## Screenshot pin overlays

New extension captures save a clean viewport image plus a separate normalized `screenshotPin` position. This is independent of the element-relative page pin. The dashboard renders an HTML/CSS marker that scales with the displayed image, pulses briefly on opening, and can be highlighted again with **Locate pin**. **Pin color** saves a viewing preference in this browser; reduced-motion preferences disable the pulse.

Screenshot pin positions are set during capture and cannot be placed or moved in the dashboard. Older screenshots without separate coordinates display as saved, including any marker already baked into the image.

## Page review requests

Admins can select **Request review** in the feedback top bar or a project card. Add up to 20 page URLs from that project's approved websites, up to 20 recipient email addresses, optional review notes, and a guide expiration. Preview the email before sending. Each recipient receives a separate email listing the pages and a shared review guide link.

Visitor-enabled projects offer direct, no-sign-in feedback links. Visitor guides and guides containing only uploaded files grant no extension or inbox access. Disabling visitor feedback stops website submissions through existing visitor guides. Other projects use the existing extension installation and email-code instructions, restricted to the supplied recipients. Review guides reuse invitation expiry and revocation in Projects. Delivery results distinguish sent email, development/staging capture, and failures; the guide can also be copied manually. Staging continues to capture mail in Mailpit rather than deliver to external inboxes.

**Hide feedback tab** in extension Settings pauses automatic activation and removes the side tab. Use the extension button to toggle a temporary sidebar on the right, or use the pinning shortcut. Toolbar-opened sidebars close on reload or navigation; they are not restored on reopened pages. Clicking a feedback item for another page still opens that specific item after navigation.

## Appearance

The app and extension default to **System**, following changes to your operating system's light/dark appearance. Choose **Light**, **Dark**, or **System** using the monitor, sun, and moon icon toggles in app Settings or extension Settings. Shared pages and the sign-in screen have centered footer toggles. The app preference is saved locally and shared across app tabs; the extension preference is saved separately in this browser and applies immediately to its popup, settings, sidebar, and pin details. Screenshots retain their original colors.

## Searchable dropdowns

Select fields use a shared searchable dropdown in the app and extension. Arrow keys move through options; Enter selects, Escape closes, and Tab continues through the form. Menus open above scrolling panels, support empty results, and retain native form values and required-field validation underneath. Mobile and touch inputs, textareas, and dropdown search fields use at least 16px text to prevent focus zoom while leaving pinch zoom enabled.

## Dashboard routes

The dashboard uses SvelteKit route pages and a shared authenticated layout:

- `/inbox` — feedback list, with `projectId`, `status`, `assigneeId`, `q`, and `environment` filters in the query string.
- `/inbox/[id]` — a selected report beside that same list. Detail links and Close preserve the current filters.
- `/projects` — project table and visitor-feedback settings.
- `/settings/profile` — personal profile details (`/settings` redirects here).
- `/settings/appearance` — light, dark, and automatic theme preferences.
- `/settings/white-labeling` — workspace branding (`/settings/account` redirects here).
- `/settings/api-access` — scoped API keys and `/api/v1` reference (`/api-access` redirects here).
- `/settings/devices` — extension sign-in and paired browsers (`/devices` redirects here).
- `/settings/invitations` — external reviewer invitation links.
- `/login` — sign-in, with a validated local `next` destination for protected deep links.

The root redirects to `/inbox`; existing `/?login=...` email links still work. Navigation uses real links, so refresh, browser history, copied URLs, and opening a report in a new tab preserve the destination. Page loaders render initial data on the server and mutations invalidate only the relevant data. Public `/join/[token]` and `/feedback/[id]` forms retain their existing URLs and access rules.

## Upload images and PDFs for review

In **Request review**, choose a project and select **Images or PDFs**. PNG, JPEG, GIF, WebP, and PDF files up to 10 MB each are stored with the project in MongoDB. A review can include up to 20 files and page URLs combined. Send the review request to create the review guide. Uploaded files do not need to match the project’s website origins.

The guide’s **Open file and leave feedback** links show the image or PDF alongside a feedback form. Anyone holding the guide can review its files without an extension or account until the invitation expires or is revoked. Workspace users can also open file links from inbox feedback. Submitted feedback uses the file’s stable URL and appears in the inbox; review tokens are not stored in feedback URLs. Include PDF page numbers in the feedback details.

Files are private to workspace users before they are included in a review. Removing a file from the request excludes it from that guide; it does not delete the stored upload. Adapter-node deployments need `BODY_SIZE_LIMIT=11000000` (already set in Compose).

Signed-in extension users can capture notes and screenshots on any HTTP(S) website, including sites outside a project’s configured locations. The report form lets you choose any accessible project. It defaults to a project matching the current website’s exact origin, preferring the paired project when multiple projects match; otherwise it falls back to the paired project. The selection stays local to the tab. Admins can choose Create a new project in the picker, enter its name, and save the pending report there; the new project uses the current website as its location. Reload the extension after installing an updated build. Chrome internal pages and other browser-protected pages do not allow extension injection. Project locations still control public visitor feedback, review requests, and local file access. Existing automatic-activation settings retain their previous sites until saved again with all-website permission.

Usernames are case-insensitive and use 3–32 letters, numbers, or underscores, starting with a letter. Existing accounts receive a unique default username; names remain blank until supplied by the user. Mention suggestions search usernames and names. Saved tags retain their original user identity when a username changes; older email tags remain linked and display a username when available.

## External Issues API (`/api/v1`)

Admins can open **API access** (`/api-access`) to create and revoke scoped API keys (`fnk_...`) for bringing feedback from external systems (support desks, forms, scripts, webhooks, bots, CI) into the portal as issues. Only a SHA-256 hash and display prefix are stored in MongoDB; plaintext keys are shown once on creation.

Keys can be restricted to a single project or granted workspace-wide access, with granular `issues:write` and `issues:read` permissions and optional expiration. Requests authenticate with `Authorization: Bearer <api-key>` or `X-API-Key: <api-key>`. Session cookies are never honored on `/api/v1/*`, so CORS preflight works cleanly without CSRF exposure.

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
