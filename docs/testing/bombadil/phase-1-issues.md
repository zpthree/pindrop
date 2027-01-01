# Phase 1 Bombadil Specifications: Core Issue Management

Phase 1 covers Pindrop's core issue lifecycle across three focused specifications:

1. **[Creating issues (`create-issues`)](./create-issues.md)** — Detailed in its own dedicated reference guide.
2. **Browsing, filtering, and navigating issues (`browse-issues`)** — Documented below.
3. **Editing issues, approvals, comments, reactions, and Markdown tasks (`issue-detail`)** — Documented below.

---

## 1. Browse, Filter & Navigate Issues (`browse-issues`)

- **Spec file:** [bombadil/specs/browse-issues.spec.ts](../../../bombadil/specs/browse-issues.spec.ts)
- **Start URL:** `/issues` (authenticated as synthetic admin `admin@bombadil.test`)
- **Manual run:**
  ```sh
  npm run test:bombadil:browse-issues
  npm run test:bombadil:browse-issues -- --server build --time-limit 45s
  ```

### Seeded Data Used

Seven issues seeded across two projects (`Storefront`, `Marketing Site`), all four statuses (`open`, `in_progress`, `changes_required`, `resolved`), and two assignees (`Alex Admin`, `Sam Teammate`) so every filter combination exercises real rows and empty-state transitions.

### Expectations (Properties)

In addition to built-in `noUncaughtExceptions` (`G01`), `noUnhandledPromiseRejections` (`G02`), `noHttpErrorCodes` (`G03`), `noConsoleErrors` (`G04`), and shared `g03_noUnexpectedApiHttpErrors`, `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **G08** | `g08_routeAndContentAgree` | Every state on `/issues` or `/issues/:id` | List table and empty state are mutually exclusive; when unfiltered unresolved view fits on one page, `rows.length === issueCount`. Detail routes display non-empty headings. | Empty state renders alongside rows, or unfiltered row count disagrees with nav badge. |
| **B01** | `b01_projectFilterMatchesVisibleRows` | `/issues` with `projectId` in URL | Every visible row's `.report-project` matches the selected project label. | Filtering by `Storefront` displays a `Marketing Site` issue. |
| **B02** | `b02_statusFilterMatchesVisibleRows` | `/issues` with `status` in URL (or synced default Unresolved) | Every visible row's `.status-tag[data-status]` matches the applied status filter (and default Unresolved never renders `resolved`). | Default Unresolved list shows a `Done` issue, or `in_progress` filter returns an `open` issue. |
| **B03** | `b03_saveFilterAppliesDraftToUrl` | Click `Save filter` with changed draft | Within **4s**, URL search params (`q`, `projectId`, `status`, `assigneeId`) update to match the trimmed draft values (unless superseded by another navigation/reset). | Clicking `Save filter` drops the search query or leaves stale URL params. |
| **B04** | `b04_resetClearsAllFilters` | Click `Reset` | Within **4s**, URL search string becomes empty and the default unresolved list (`rows.length > 0`, no `resolved` rows) is restored. | `Reset` clears inputs visually without clearing saved `feedbackView` or URL params. |
| **B05** | `b05_filtersSurviveReload` | Browser `Reload` on `/issues` | Within **5s**, active URL filters and visible row count match pre-reload state. | Reloading `/issues?status=in_progress` resets to unfiltered issues. |
| **B06** | `b06_clickingIssueRowOpensMatchingDetail` | Click an issue row link `a.report-link` | Within **4s**, navigates to `/issues/:id` with `<h1>` matching the clicked row's title. | Clicking a row opens the wrong record or blank detail view. |
| **B07** | `b07_navBadgeNeverNegative` | Every state | The `Issues` nav badge count is always `>= 0`. | Badge displays negative or `NaN` count. |

### Actions & Weights

| Generator | Weight | Behavior |
|---|---:|---|
| `waitForHydration` | `100` | Waits for SvelteKit `searchSelect` hydration before submitting filter forms. |
| `paceAction` | `55` | 350ms realistic think-time pause to stay within Pindrop's real 180 req/min API rate limit. |
| `statusFilterActions` | `28` | Selects different status filter values (`""`, `open`, `in_progress`, `changes_required`, `resolved`, `all`). |
| `searchQueryActions` | `26` | Sets search input (`""`, `"Checkout"`, `"Navigation"`, `"Pricing"`, `"Seeded"`, `"no-matching-term-xyz"`). |
| `projectFilterActions` | `26` | Switches project filter across All, `Storefront`, and `Marketing Site`. |
| `saveFilterAction` | `24` | Clicks `Save filter` only when draft filters differ from applied URL filters. |
| `assigneeFilterActions` | `18` | Switches assignee filter across All, `admin@bombadil.test`, and `member@bombadil.test`. |
| `resetFilterAction` | `12` | Clicks `Reset` when any filter is currently applied. |
| `openRowOrReturnActions` | `10` | Opens visible issue rows on `/issues` or clicks `Issues` nav link to return from `/issues/:id`. |
| `targetViewportActions` / `viewports` / `scroll` | `10` / `5` / `8` | Exercises all 6 target device widths (`360×780`..`1440×900`), CSS breakpoints, and scrolling. |
| `reloadAction` / `back` / `forward` | `6` / `4` / `3` | Tests browser reload and history navigation. |

---

## 2. Issue Detail, Approvals, Comments & Markdown (`issue-detail`)

- **Spec file:** [bombadil/specs/issue-detail.spec.ts](../../../bombadil/specs/issue-detail.spec.ts)
- **Start URL:** `/issues/<seeded-detail-issue-id>` (authenticated as admin)
- **Manual run:**
  ```sh
  npm run test:bombadil:issue-detail
  npm run test:bombadil:issue-detail -- --server build --time-limit 45s
  ```

### Seeded Data Used

`"Checkout spacing and task list review"` on `Storefront`, pre-populated with a Markdown task list (`- [ ] Verify mobile CTA spacing`, `- [x] Confirm desktop subtotal alignment`), assigned to `Alex Admin`, and containing comments from both `Sam Teammate` and `Alex Admin`.

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors` (permitting expected `409` conflict if resolving races with toggling required approvers), `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **E03** | `e03_pendingApprovalsBlockResolve` | Any state with `pendingApprovals > 0` and `status !== "resolved"` | The `resolved` `<option>` in the sidebar status `<select>` MUST be `disabled`. | Issue can be marked Done while required approvals are still pending. |
| **E04** | `e04_approvalToggleUpdatesProgress` | Click `Approve changes` or `Revoke approval` | Within **4s**, `.approval-progress` increments (`+1`) on approve or decrements (`-1`) on revoke. | Approving leaves progress stuck at `0/1`. |
| **E05** | `e05_postingCommentAddsMessage` | Non-blank composer draft + click `Comment` | Within **5s**, `commentCount` increases by `+1` and composer textarea resets to `""`. | Comment fails to render or composer retains submitted text. |
| **E06** | `e06_commentPreviewPreservesDraft` | Click `Preview` or `Write` with draft text | Composer draft value remains intact across mode switches. | Switching to Preview and back clears the comment draft. |
| **E07** | `e07_reactionToggleUpdatesCount` | Click `.reaction-btn` (`Thumbs up`) | Within **4s**, total visible reaction count changes by exactly `1`. | Clicking reaction leaves `aria-pressed` or count unchanged. |
| **E09** | `e09_deleteCommentConfirmationRespectsChoice` | Confirmation dialog open + click `Delete comment` or `Cancel` | Confirming decrements `commentCount` by `1` within **4s**; cancelling closes dialog within **2s** leaving `commentCount` unchanged. | Cancelling still deletes the comment, or confirming leaves it visible. |
| **E10** | `e10_descriptionTaskCheckboxFlips` | Click an interactive checkbox in `.description` | Within **4s**, the checkbox checked state flips and persists via `PATCH /api/reports/:id`. | Checkbox snaps back or fails to persist. |
| **E11** | `e11_reloadPreservesIssueDetail` | Browser `Reload` on `/issues/:id` | Within **5s**, reloaded page matches pre-reload `heading`, `status`, `dueDate`, `requiredCount`, `approvedCount`, `commentCount`, and description task states. | Status, due date, approval, or task toggle only updated optimistically and vanishes on reload. |

### Actions & Weights

| Generator | Weight | Behavior |
|---|---:|---|
| `waitForHydration` | `100` | Waits for SvelteKit hydration on initial load and after reloads. |
| `confirmDialogActions` | `80` | When delete confirmation modal is open, clicks either `Delete comment` or `Cancel`. |
| `paceAction` | `50` | 350ms think-time pause for rate-limit compliance. |
| `commentSubmitAndPreviewActions` | `28` | Submits non-blank comments and switches between `Write` and `Preview`. |
| `commentDraftActions` | `26` | Fills composer with plain text, formatted Markdown, or Markdown task lists. |
| `approvalActions` | `18` | Toggles required approver badges (`Require` / `Required`) and clicks `Approve changes` / `Revoke approval`. |
| `statusChangeActions` | `16` | Changes sidebar status across all currently enabled status options. |
| `taskCheckboxActions` | `16` | Clicks interactive task checkboxes inside `.description`. |
| `reactionActions` | `14` | Toggles `Thumbs up` reactions on visible comments (skipping `aria-disabled="true"`). |
| `dueDateActions` | `12` | Sets or clears sidebar due date (`""`, `2026-09-15`, `2028-02-29`, `2030-05-01`). |
| `editAndDeleteCommentActions` | `12` | Edits own comments (modifying body + `Save changes` / `Cancel`) and opens delete confirmation when multiple own comments exist. |
| `reloadAction` / viewports / `scroll` | `8` / `12` / `6` | Tests reload persistence, target viewports, and scrolling. |
