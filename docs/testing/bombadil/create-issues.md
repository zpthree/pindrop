# Bombadil Specification Reference: Creating Issues (`create-issues`)

- **Specification file:** [bombadil/specs/create-issues.spec.ts](../../../bombadil/specs/create-issues.spec.ts)
- **Seed fixtures:** [bombadil/fixtures.json](../../../bombadil/fixtures.json)
- **Coverage analyzer:** [bombadil/report.mjs](../../../bombadil/report.mjs)
- **Runner:** [bombadil/run.mjs](../../../bombadil/run.mjs)
- **Parent guide:** [docs/testing/bombadil.md](../bombadil.md)

This document details **what is seeded**, **every expectation (property) checked**, **every action Bombadil can perform**, and **observed baseline coverage evidence** for Pindrop's reference issue-creation specification (`/issues` -> "New issue" dialog -> `/issues/:id`).

---

## 1. Scope, Actors, and Seeded Fixtures

### Actor & Starting State

- **Actor:** Authenticated synthetic organization administrator (`admin@bombadil.test`) signed in via real `/api/auth/request` + `/api/auth/code` flow with a live `feedback_session` cookie.
- **Starting URL:** `/issues` (unfiltered view; no query parameters or saved view filters).

### Seeded Data (`bombadil/fixtures.json`)

Every isolated run starts with a clean MongoDB instance seeded via real HTTP endpoints:

| Fixture | Values | Purpose |
|---|---|---|
| **Projects** | `Storefront`, `Marketing Site` | Verifies default project selection and project switching (`C02`) plus project-scoped proof matching (`C16a`, `C17`). |
| **Active proof** | Project: `Storefront`<br>Title: `Storefront checkout review`<br>URL: `https://storefront.example.test/checkout` | Exercises automatic proof linking (`C17`, including trailing `/` and `#fragment` variants) and explicit separate-issue opt-out (`C16b`). |
| **Baseline issue** | Project: `Marketing Site`<br>Title: `Seeded baseline issue`<br>URL: `https://marketing.example.test/pricing`<br>Environment: `staging` | Ensures `/issues` starts with a real persisted issue (`issueCount === 1`), verifying non-empty list rendering and layout immediately from state 0. |

### Safety & Scope Boundaries

- Actions are intentionally scoped to opening/closing the `"New issue"` modal, editing its fields, submitting valid and invalid drafts, reloading created issue detail pages, returning to `/issues`, scrolling, and resizing viewports.
- Unrelated or destructive flows (logout, account/org settings, issue deletion, filtering, editing existing issues) are excluded from this specification so exploration stays concentrated on creation invariants and never destroys the test session.

---

## 2. Expectations: What Must Be True (Properties)

Bombadil evaluates every top-level exported `Formula` at every captured browser state.

### 2.1 Application-Wide Properties (`G01`–`G08`, `G10`)

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **G01** | `noUncaughtExceptions` *(built-in)* | Every state | Zero uncaught JavaScript exceptions on the page. | A Svelte handler throws `TypeError` when submitting or resizing. |
| **G02** | `noUnhandledPromiseRejections` *(built-in)* | Every state | Zero unhandled promise rejections. | A failed `fetch('/api/reports')` rejects without being caught by `createFormAction`. |
| **G03** | `noHttpErrorCodes` *(built-in)* & `g03_noUnexpectedApiHttpErrors` | Every state | Page navigation status is always `< 400`; no `/api/*` `fetch` returns `>= 500` or unexpected `4xx` (only intentional `400` validation rejections on `POST /api/reports` are permitted). | `/api/reports` returns `500`, or `/api/projects` returns `403`/`404`. |
| **G04** | `noConsoleErrors` *(built-in)* | Every state | Zero `console.error` calls. (Pindrop handles expected `400` validation errors in UI state without logging `console.error`.) | Application logs an unhandled error or hydration error to console. |
| **G05** | `g05_noHorizontalOverflow` | Every state across all viewports | `document.documentElement.scrollWidth <= window.innerWidth`. Intentional horizontal scrolling inside `.table-region` or `<dialog>` does not trigger this check. | At `360px` width, the header or modal overflows the viewport horizontally. |
| **G06** | `g06_primaryControlsReachable` | Every state | On `/issues` and `/issues/:id` (modal closed), the `"New issue"` button has non-zero bounds horizontally inside the viewport. When the modal is open, the dialog, `Close`, `Create issue`, and required inputs (`title`, `url`, `environment`) are rendered horizontally inside the viewport. | Submit button is pushed outside the right edge of the viewport on mobile. |
| **G07** | `g07_resizePreservesDraft` | Open, non-busy dialog + `SetViewport` action | In the immediately following state, the dialog remains open and all 7 form fields (`projectId`, `title`, `pageUrl`, `environment`, `description`, `dueDate`, `separateIssue`) match their pre-resize values. | Resizing across a mobile/desktop breakpoint remounts `<NewFeedback>` and wipes the draft. |
| **G08** | `g08_routeAndContentAgree` | Every state | On `/issues` (unfiltered): `#feedback-detail` is absent, and `rowCount`/`hasEmptyState` agree with the `Issues` nav badge count. On `/issues/:id`: `#feedback-detail` matches `:id` with non-empty heading, project name, environment, and a valid status (`open`, `in_progress`, `changes_required`, `resolved`). | URL changes to `/issues/:id` but list table stays mounted or heading renders blank. |
| **G10** | `c14_createdIssueSurvivesReload` | On `/issues/:id` (modal closed) + `Reload` action | Within 5s, the reloaded page renders the exact same issue ID and field values (see `C14` below). | Created issue disappears or loses due date/proof link on full reload. |

### 2.2 Issue Creation Properties (`C01`–`C20`)

> **Correlation rule:** Every successful creation property (`C01`–`C08`, `C13`, `C16`, `C17`, `C20`) verifies fields on a **newly created issue ID** (`detail.id !== beforeIssueId`) rather than checking page-wide text that could match an older issue.

| ID | Exported Symbol | Trigger | Required Observation & Deadline | Example Failure |
|---|---|---|---|---|
| **C01 / C13** | `c01_validSubmissionCreatesOneIssue` | Dialog open, not busy, HTML5-valid & server-valid + click `Create issue` | Within **5s**, the dialog closes (`dialogForm === null`), the app navigates to a new `/issues/:id` (`detail.id !== beforeIssueId`), and the `Issues` nav badge increases by exactly `+1`. | Dialog stays open after creation, navigates to the old issue, or badge jumps by `+2`. |
| **C02** | `c02_createdIssuePreservesProject` | Valid submission | Within **5s**, the new issue's sidebar displays the exact selected `projectName`. | User picks `Marketing Site`, but issue saves under default `Storefront`. |
| **C03** | `c03_createdIssuePreservesTitle` | Valid submission | Within **5s**, the new issue's `<h1>` equals `title.trim()`. | Leading/trailing whitespace is kept or title is truncated unexpectedly. |
| **C04** | `c04_createdIssuePreservesDescription` | Valid submission | Within **5s**:<br>• **Blank / whitespace-only (`C04a`)**: renders `"No description provided."`.<br>• **Plain text (`C04b`)**: normalized `.description` text equals the trimmed submitted text verbatim.<br>• **Markdown (`C04c`)**: preserves interactive task checkboxes (`input[type="checkbox"][data-task-index]` checked/unchecked counts), rendered `<a href>` link destinations, `<strong>` bold text, `<code>` inline code, and label prose. | Submitted `"Checkout CTA overlaps summary"` renders wrong text, or `- [ ] Verify mobile` renders plain text without a checkbox. |
| **C05** | `c05_createdIssueNormalizesUrl` | Valid submission | Within **5s**:<br>• **HTTP(S) URL (`C05a`)**: `.location-block a` displays the server-canonicalized URL (`new URL(trimmed)` with `#fragment` stripped).<br>• **`file:///` URL (`C05b`)**: renders header `.file-actions` ("Copy file URL" / "Open file") and omits `.location-block`. | Fragment `#payment-step` is stored verbatim, or `file:///` renders a broken web link. |
| **C06** | `c06_createdIssuePreservesEnvironment` | Valid submission | Within **5s**, `.badge.environment` equals `environment.trim()`. | Padded `"  staging  "` renders un-trimmed or reverts to `"production"`. |
| **C07** | `c07_createdIssuePreservesDueDate` | Valid submission | Within **5s**, sidebar `<input type="date">` value equals the submitted `YYYY-MM-DD` string (including leap day `2028-02-29`), or `""` when omitted. | Timezone conversion shifts `2026-01-15` to `2026-01-14`. |
| **C08** | `c08_createdIssueStartsOpen` | Valid submission | Within **5s**, sidebar status `<select>` value is `"open"`. | Newly created issue defaults to another status or empty value. |
| **C09a** | `c09a_htmlInvalidSubmissionBlocked` | Dialog open, not busy, `!form.htmlValid` + click `Create issue` | Next state: dialog stays open, route and issue count are unchanged, and `apiTelemetry.createFetchCount` does **not** increment (blocked client-side without calling `/api/reports`). | Malformed URL `"not-a-url-ab"` sends a network request or closes the dialog. |
| **C09b** | `c09b_serverInvalidSubmissionRejected` | Dialog open, not busy, `htmlValid && !serverValid` (e.g., whitespace-only title/environment, `ftp://`, or `user:pass@` URL) + click `Create issue` | Within **5s**: a **fresh** `POST /api/reports` round-trip completes with HTTP `400` (`createFetchCount > beforeFetches` and `latestCreateStatus === 400`), dialog remains open and non-busy, `p.error[role="alert"]` matches the exact expected server validation message, and route & issue count are unchanged. | Submitting `ftp://host.example.test/x` silently fails, leaves a stale unrelated error without hitting the server, or creates an issue. |
| **C10** | `c10_rejectedSubmissionPreservesDraft` | Any invalid submission (HTML5 or server-side) | After rejection, all 7 form fields (`projectId`, `title`, `pageUrl`, `environment`, `description`, `dueDate`, `separateIssue`) retain their exact pre-submit values. | Server rejects `ftp://...` and resets the user's description or due date. |
| **C11** | `c11_cancellingDialogCreatesNoIssue` | Dialog open, not busy, project dropdown closed + dismissal via **Close button (`C11a`)**, **Escape key (`C11b`)**, or **backdrop click (`C11c`)** | Within **2s**, dialog closes (`dialogForm === null`), route is unchanged, and issue count is unchanged. | Clicking the modal backdrop or pressing Escape leaves the dialog stuck open or triggers submission. |
| **C14** | `c14_createdIssueSurvivesReload` | On `/issues/:id` (dialog closed) + `Reload` | Within **5s**, reloaded `/issues/:id` preserves `id`, `heading`, `projectName`, `environment`, `status`, `dueDate`, `pageUrl`, `hasLegacyFileActions`, `parentProofTitle`, and `descText`. | Issue fields were only rendered optimistically and disappear on reload. |
| **C16** | `c16_separateIssueRemainsIndependentOfProof` | Valid submission where either (a) project/URL do not match an active proof (`C16a`: different path, query `?step=2`, or `Marketing Site`), or (b) `Storefront` + active proof URL with `separateIssue` checked (`C16b`) | Within **5s**, the new issue detail sidebar has **no** `.parent-proof-card` (`parentProofTitle === null`). | Checking "Add as a separate issue" still auto-links the issue to `"Storefront checkout review"`. |
| **C17** | `c17_matchingIssueLinksToActiveProof` | Valid submission on `Storefront` with URL matching the active proof (`https://storefront.example.test/checkout`, `.../checkout/`, or `.../checkout#payment-step`) and `separateIssue` unchecked | Within **5s**, the new issue detail sidebar displays `.parent-proof-card` with title `"Storefront checkout review"`. | Trailing slash or `#fragment` breaks active proof matching. |
| **C18** | `c18_navBadgeMonotonicInUnfilteredWorkflow` | Every transition with numeric `issueCount` | In this unfiltered, create-only workflow, `after >= before && after <= before + 1`. *(Note: scoped explicitly to unfiltered creation; filtered views follow the active filter's unresolved count.)* | Nav badge drops unexpectedly or jumps by `+2`. |
| **C19** | `c19_savingLocksSubmitAndClose` | Any state where `dialogForm.busy === true` | Both the submit button (`Create issue`) and `Close` button are `disabled`. | User can click `Close` or double-click `Create issue` while the request is in flight. |
| **C20** | `c20_recoveringAfterRejectionSucceeds` | Dialog currently showing a server rejection (`errorText.length > 0`), edited to valid values + click `Create issue` | Within **5s**, dialog closes, navigates to a new `/issues/:id`, and increments `issueCount` by `+1`. | Previous error state permanently wedges the form or blocks subsequent valid submissions. |

> **Properties intentionally owned by Playwright (not Bombadil):**
> - **C12** — Concurrent / rapid double-submit idempotency under controlled network throttling.
> - **C15** — Database-level verification that unrelated persisted issues remain completely unmodified.
> - **G09, G11, G12** — Persisted DB rollback, cross-organization data isolation, and role-based access enforcement.

---

## 3. Actions: What Bombadil Can Do

Actions are decomposed by user intent and combined via `weighted([...])` in `createIssueActions`. Separating **typing into empty fields** from **clearing populated fields**, and **valid submissions** from **invalid submissions**, keeps exploration realistic while still discovering destructive edits, cancellations, and error recoveries.

| Generator | Weight | Guard (When Active) | Concrete Actions & Input Classes |
|---|---:|---|---|
| `openOrReturnActions` | `35` | Modal is closed | Click `"New issue"` button; when on `/issues/:id`, also offer clicking the `Issues` nav link to return to `/issues`. |
| `dialogProjectOptionClick` | `70` | Modal open, not busy, project dropdown open | Click any visible project option (`Storefront` or `Marketing Site`). High weight ensures an opened dropdown is resolved promptly. |
| `dialogRequiredFocusClicks` | `60` | Modal open, not busy, dropdown closed | Focus an empty required field (`title`, `url`, or `environment`) that is not already focused. |
| `dialogFillEmptyTitle` | `85` | `title` focused and currently empty | Weighted text generation:<br>• Normal titles (`[A-Za-z0-9][A-Za-z0-9 _:-]{3,32}`, weight 5)<br>• Leading/trailing whitespace titles (`  [A-Za-z]{4,10} [0-9]{1,3}  `, weight 3)<br>• Structured titles (`Checkout ... issue ...`, weight 2)<br>• Server-invalid whitespace-only (` {2,5}`, weight 2) |
| `dialogFillEmptyUrl` | `85` | `url` focused and currently empty | Weighted URL generation:<br>• Active-proof exact URL (`https://storefront.example.test/checkout`, weight 6)<br>• Active-proof trailing slash (`.../checkout/`, weight 4)<br>• Active-proof `#fragment` (`.../checkout#payment-step`, weight 6)<br>• Non-matching query variant (`.../checkout?step=2`, weight 2)<br>• Random `https://` URLs with optional `#fragment` (weight 4) & `http://...:port` (weight 2)<br>• Local `file:///` URLs (`.html`/`.pdf`/`.png`, weight 3)<br>• Server-rejected `ftp://` (weight 2) & credentialed `https://user:pass@...` (weight 2)<br>• HTML5-invalid `not-a-url-...` (weight 2) |
| `dialogFillEmptyEnvironment` | `50` | `environment` focused and currently empty | Valid environments (`production`, `staging`, `preview`, `local`, `qa-N`, weight 5), whitespace-padded (`  [a-z]{3,8}  `, weight 3), and server-invalid whitespace-only (` {2,4}`, weight 2). |
| `dialogFillEmptyDescription` | `85` | `description` focused and currently empty | Weighted description generation:<br>• Random plain text (`Observed ... shift on ... view.`, weight 5)<br>• Padded plain text (`  Checkout CTA overlaps summary on narrow screens.  `, weight 4)<br>• Multiline Markdown task list (`- [ ] ...` + `- [x] ...`, weight 4)<br>• Markdown link (`See [checkout spec](https://docs.example.test/checkout)...`, weight 3)<br>• Markdown bold + inline code (`**Urgent:** inspect \`submitOrder\`...`, weight 3)<br>• Whitespace-only (`"   "`, trims to blank placeholder, weight 2) |
| `dialogFocusDescription` | `48` | Required fields populated, `description` empty and not focused | Click `<textarea>` to encourage populating descriptions before submitting. |
| `dialogToggleSeparateIssue` | `14` | Modal open, not busy, dropdown closed | Click the `"Add as a separate issue"` checkbox (exercises both `C16b` opt-out and `C17` auto-link). |
| `dialogOpenProjectCombobox` | `10` | Modal open, not busy, dropdown closed | Click the project combobox button to switch between `Storefront` and `Marketing Site`. |
| `dialogClearOrRepairField` | `10` | Modal open, not busy, dropdown closed | **Repair mode:** if a server validation alert is visible, repairs the specific invalid field (`title`, `environment`, or `url`) to drive `C20` recovery.<br>**Clear mode:** clears one populated text field (`title`, `url`, `environment`, or `description`) via `setFieldValue` so drafts can be edited or invalidated without constantly erasing work. |
| `dueDateActions` | `10` | Modal open, not busy, dropdown closed | Sets `<input type="date">` via locale-independent `setDueDateValue` to a different candidate from `""`, `2026-01-15`, `2027-06-30`, `2028-02-29` (leap day), `2030-12-31`. |
| `dialogSubmitValidAction` | `75` | Modal open, not busy, dropdown closed, `htmlValid && serverValid` | Click `Create issue` to submit a valid draft. |
| `dialogSubmitInvalidAction` | `16` | Modal open, not busy, dropdown closed, `!htmlValid \|\| !serverValid` | Click `Create issue` to test HTML5 blocking (`C09a`) or server 400 rejection (`C09b`). |
| `dialogDismissActions` | `5` | Modal open, not busy, dropdown closed | Equal choice across all three dismissal methods (`C11`): click `Close`, press `Escape` (`PressKey` code `27`), or click modal backdrop outside the dialog bounding box. |
| `detailReloadAction` | `16` | Modal closed, on `/issues/:id`, last action was not `Reload` | Triggers browser `"Reload"` to verify reload persistence (`C14` / `G10`). |
| `targetViewportActions` | `4` | Any state | `SetViewport` to one of the 6 target device presets different from the current size (`360×780`, `390×844`, `768×1024`, `1024×768`, `1280×900`, `1440×900`). |
| `viewports` *(built-in)* | `2` | Any state | Bombadil's built-in media-query breakpoint viewport generator. |
| `scroll` *(built-in)* | `2` | Any state | Bombadil's built-in scroll generator across page and scrollable containers. |

---

## 4. Observational Extractors & State Key Hygiene

All `extract(...)` cells are strictly read-only and JSON-serializable:

- **Core state cells (part of Bombadil's exploration state key):** `currentPath`, `currentIssueId`, `viewportSize`, `hasHorizontalOverflow`, `issueCount`, `listState`, `detailState`, `dialogForm`, `controlReachability`.
- **Excluded telemetry & coordinate cells (`.setStateKeyBehavior("excluded")`):** `apiTelemetry`, `lastActionSummary`, `pageControls`, `dialogControls`. Excluding monotonic counters and pixel coordinates keeps Bombadil's state-space graph compact while still recording full snapshots in every trace for properties and [bombadil/report.mjs](../../../bombadil/report.mjs).
- **Fresh HTTP 400 verification:** `apiTelemetry` reads `window.performance.getEntriesByType("resource")` for same-origin `fetch` calls to exact pathname `/api/reports` (empty query string, which uniquely identifies `POST /api/reports` creations). Comparing `createFetchCount` before and after clicking `Create issue` proves both that HTML5-invalid submissions never hit the server (`C09a`) and that every server-invalid rejection completed a fresh HTTP `400` round-trip (`C09b`). If a long single run approaches the browser's 250-entry resource buffer (`resourceBufferNearFull`), `C09b` degrades gracefully to validating the alert text without false failures.

---

## 5. Observed Baseline Evidence

### Run A — 1-Minute Fuzz Campaign (`dev` server, 2027-01-01)

Command:
```sh
npm run test:bombadil -- bombadil/specs/create-issues.spec.ts --mode fuzz --time-limit-fuzz 1m --time-limit-run 20s
```

- **Outcome:** `0` violations across **3 runs** (**705 states**, **12 distinct issues created** across `Storefront` and `Marketing Site`, **34 distinct viewports** exercised).
- **Coverage:** **33 / 33 checks 🟢 Passed**, `0` Failed, `0` Not reached, `0` Inconclusive:
  - Descriptions: 8 blank (`C04a`), 3 plain text (`C04b`), 1 Markdown (`C04c`)
  - URLs: 9 HTTP(S) (`C05a`), 3 `file:///` (`C05b`)
  - Due dates: 5 explicit (`C07a`), 7 omitted (`C07b`)
  - Proof linking: 5 auto-linked (`C17`), 1 explicit separate-issue opt-out on active proof URL (`C16b`), 6 non-matching unlinked (`C16a`)
  - Rejections & recovery: 17 HTML5-blocked (`C09a`), 5 fresh HTTP 400 server rejections (`C09b`), 22 draft-preserved checks (`C10`), 1 post-rejection recovery (`C20`)
  - Dismissals: 7 Close (`C11a`), 10 Escape (`C11b`), 10 backdrop clicks (`C11c`)
  - Persistence & UI locks: 7 detail reloads (`C14`), 22 viewport resizes preserving open drafts (`G07`), 39 saving-state lock observations (`C19`)

### Run B — 25-Second Single Run (`--server build`, 2027-01-01)

Command:
```sh
npm run build && npm run test:bombadil:create-issues -- --server build --time-limit 25s
```

- **Outcome:** `0` violations (**367 states**, **5 distinct issues created**, **15 distinct viewports**, **3 `#fragment` URLs stripped and verified**, **5 fresh HTTP 400 rejections**).
- **Coverage:** `30 / 33` checks 🟢 Passed in a single short 25s run (`C05b`, `C16b`, `C17` not reached in that short single run, confirming why multi-run `--mode fuzz` is recommended when enforcing `--require-coverage`).
