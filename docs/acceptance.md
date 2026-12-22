# Implementation acceptance evidence

> **Archive** — This historical verification log records commands and observed results from 2026-11-04. Some routes, tools, and workflows have changed since that run.

| Increment | RED observed | GREEN observed |
| --- | --- | --- |
| Auth policy | `npm test`: `ERR_MODULE_NOT_FOUND` for `policy.js` (1 failing test) | Implemented closed exact domain policy and expiry boundary. `npm test`: 1 pass. |
| Mongo authentication | `npm test`: missing `store.js` (policy passed; new test failed) | Implemented real Mongo store. `npm test`: 2 pass; atomic concurrent reuse, expiry, explicit admin/member, hashed sessions, new store session lookup and logout. |
| URL/pin/role/filter policy | `npx tsx --test tests/validation.test.ts`: missing `canonicalPage` export | Implemented policy. Same command: 1 pass. |
| Durable feedback/devices | `npx tsx --test tests/feedback.test.ts`: `store.createProject is not a function` | Implemented projects, device pairing/revocation, reports/embedded PNG, comments/status/assignee. Same command: 1 pass against real mongod, including a client disconnect/reconnect before readback. |
| HTTP request boundaries | `npx tsx --test tests/security.test.ts`: missing `security.js` | Implemented same-origin cookie mutation gate and explicit extension origin gate. Same command: 1 pass. |

Additional verification actually run:

- `npm run check`: 0 errors, initially 2 modal semantic warnings. Modal wrappers were subsequently adjusted; later verification is recorded below.
- `npm run test:http`: PASS. Real MongoDB + live SvelteKit API, closed domain, cross-origin mutation denial, login, atomic reuse rejection, HttpOnly cookie, project/report creation, comment, status, assignee, app restart, persistent session/report, combined filters and canonical URL, byte-for-byte PNG readback, pairing, device project boundary, CORS denial, revocation, logout. No tokens/links/cookies were printed.
- `npm run build:extension`: production extension build completed (popup, worker, injected content script, manifest).

No real SMTP delivery, deployment, Chrome extension installation, or browser interaction acceptance has been performed. Parent independently owns final full-suite/check/build verification.

Final focused follow-up:

- `npm run check` after modal wrapper correction: **0 errors, 0 warnings**.
- `npm run preview:setup` launched the persistent real-mongod preview with the private synthetic example.test configuration. Local probes: `/` HTTP 200; `/api/me` HTTP 401. No authentication link was requested for that preview during implementation.

## Independent verification and compatibility follow-up

Parent/subagent reran `npm test`: 5 passed, 0 failed; `npm run check`: 0 errors, 0 warnings; `npm run build`: portal and extension succeeded. Build emitted unused-import and extension default-config notices (not a clean no-warning build). `npm run test:http`: PASS real Mongo HTTP flow including app restart and PNG readback.

Added a focused missing-Origin extension transport contract after source review. RED observed: `npx tsx --test tests/extension-origin.test.ts`, 1 failure with `Bearer access requires an explicitly allowed extension origin`. Added configured identity hint handling that never authorizes cookies and never overrides an untrusted Origin. Final post-change gate results are recorded below after execution.

External preview URLs behind private authentication resolve to the hosting provider login in the browser. Through a local container-network forward the browser hydrated the login DOM and loaded CSS/JS; document width equaled viewport width at 1280px. Screenshot capture itself timed out, so no screenshot-based visual acceptance is claimed. Authenticated interaction is verified through the isolated HTTP acceptance, not browser UI.

## Parent verification and extension review fixes

Independent security review identified two medium extension findings: screenshot capture could race a tab switch, and an existing overlay could use a different tab's global environment. No critical/high server-auth blocker was identified within private-development scope.

Added worker-source behavioral regressions in `tests/extension-capture.test.ts`; all four failed against the old worker (including away-and-back tab activation, environment drift and unactivated submission). The fixed worker binds activation state per tab in trusted session storage, validates pairing/page identity and rejects capture if tab/window activation changes during the operation. Credentials never enter the content script.

Parent reran after the fixes:
- `npm test`: **10 passed, 0 failed, 0 skipped**.
- `npm run check`: **0 errors, 0 warnings**.
- Standalone extension worker/content TypeScript check: **PASS**.
- `npm run build`: portal and extension **PASS** (nonfatal unused-import/default-config notices remain).
- `npm run test:http`: **PASS**, real mongod and app-restart persistence, authentication boundaries, combined filters, report/comment/status/assignee, exact PNG readback and scoped device revocation.
- `git diff --check`: **PASS**.

The worker regressions run the real TypeScript worker source with mocked Chrome APIs. They are not real Chrome installation/capture acceptance. A narrow independent re-review passed all four extension regressions with no additional high/medium finding. Source remains uncommitted/unpushed.

## Authorized domain and staging Mailpit capture

`APP_ENV=staging` selects the Mailpit HTTP Send API at `http://mailpit:8025`, tagged `field-notes-staging`. Staging always captures (including `NODE_ENV=production` builds), rejects missing Mailpit, and never falls back to file mail or real delivery. Production rejects accidental Mailpit configuration. See the [deployment guide](deployment.md) for current production email settings.

RED: five new staging transport/security tests failed against old source. GREEN: final suite 16 passed, 0 failed/skipped; check 0 errors/warnings; portal/extension build PASS; isolated real-Mongo HTTP acceptance PASS. Existing acceptance/browser fixtures explicitly select isolated development file mail so they cannot inherit live staging capture.

Live inert sender verification captured a tagged staging message with a synthetic recipient and inert (nonfunctional) login content while real SMTP was blocked. No real login challenge, account mutation, or outside delivery was performed.

## Auth code and text controls change (pending parent gates)

Implemented email-scoped CSPRNG six-digit codes alongside magic links, HMAC storage with a private pepper, atomic shared redemption, standalone-Mongo resend replacement, five persistent wrong attempts, and persistent IP/email redemption limits. Legacy link documents remain supported. The portal supports code entry, resend/change email and the existing magic-link query route. Portal/extension action labels are text-only; meaningful pin numbers and static branding remain.

Focused real-Mongo/API and bounded label tests were run with synthetic credentials and explicit development file mail. RED→GREEN evidence is in ignored `.data/auth-icons-tdd.log`; pre-edit checksums and copies are in `.data/auth-icons-before/manifest.json`. No staging authentication mail was sent. No preview restart, commit, push or deployment was performed. Full test/check/build/HTTP/browser gates are assigned to the parent; the historical results above do not certify this change.
