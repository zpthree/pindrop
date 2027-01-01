# Phase 3 Bombadil Specifications: File Viewer, Revisions & External Reviews

Phase 3 covers Pindrop's interactive file review canvas, spatial pin tools, multi-revision file switching, and the unauthenticated guest review guide flow.

---

## 1. File Viewer, Annotations & Revisions (`file-viewer`)

- **Spec file:** [bombadil/specs/file-viewer.spec.ts](../../../bombadil/specs/file-viewer.spec.ts)
- **Start URL:** `/files/<seeded-rev2-id>?proof=<seeded-file-proof-id>` (authenticated as admin)
- **Manual run:**
  ```sh
  npm run test:bombadil:file-viewer
  npm run test:bombadil:file-viewer -- --server build --time-limit 45s
  ```

### Seeded Data Used

`bombadil/run.mjs` generates two real 320×200 PNG images (`homepage-v1.png` and `homepage-v2.png`) via pure Node zlib, uploads both through `POST /api/uploads`, attaches them as Revision 1 and Revision 2 of `"Homepage mockup proof"` via `POST /api/proofs/:id/file-revisions`, and seeds distinct pinned file issues on each revision (`"Rev 1 header spacing note"` and `"Rev 2 button alignment check"`).

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors`, `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **FV01** | `fv01_zoomControlsChangeZoomMonotonically` | Click `Zoom in` (< 250%) or `Zoom out` (> 10%) | Within **2s**, dock zoom percentage increases on `Zoom in` and decreases on `Zoom out`. | Clicking `Zoom in` leaves zoom unchanged or moves in the wrong direction. |
| **FV02** | `fv02_zoomStaysWithinBounds` | Every state with zoom dock visible | Zoom percentage always remains within `10%..250%`. | Repeated zoom clicks produce `0%`, `NaN%`, or exceed `250%`. |
| **FV03** | `fv03_commentsVisibilityToggleFlips` | Click `Hide comments` or `Show comments` | Within **2s**, hiding clears visible pins (`pinCount === 0`) and flips label to `Show comments`; showing restores visibility. | Hiding comments leaves pins rendered over the artwork. |
| **FV04** | `fv04_switchingRevisionChangesFileAndBadge` | Open `File revisions` dialog + click another revision link | Within **5s**, dialog closes, navigates to the other revision's `/files/:id` URL, and finishes loading the image. | Selecting R1 fails to navigate or leaves broken image state. |
| **FV05** | `fv05_cancelPinClearsDraft` | In placing mode + click `Cancel pin` | Within **2s**, exits placing mode and removes any `.pin.draft` marker. | Cancelling pin mode leaves a dangling `+` draft pin on the canvas. |
| **FV06** | `fv06_reloadPreservesFileViewer` | Browser `Reload` on `/files/:id` | Within **5s**, stays on the same `/files/:id` route with `imageReady === true`. | Reload breaks image content loading or redirects away. |

### Actions

- Zoom in, zoom out, fit to page; enter `Drop pin` mode, click on the rendered image canvas to place a draft pin, cancel pin mode; toggle `Hide comments` / `Show comments`; click existing spatial pins; switch `.revision-filter` tabs; open the `File revisions` modal and navigate between Revision 1 and Revision 2; toggle light/dark toolbar themes; reload; pace (350ms); scroll; resize across all target viewports.

---

## 2. External Review Guides & Guest Reviewer Experience (`review-guides-guest`)

- **Spec file:** [bombadil/specs/review-guides-guest.spec.ts](../../../bombadil/specs/review-guides-guest.spec.ts)
- **Start URL:** `/join/<seeded-token>?email=reviewer@bombadil.test` (**unauthenticated** — no session cookie attached)
- **Manual run:**
  ```sh
  npm run test:bombadil:review-guides-guest
  npm run test:bombadil:review-guides-guest -- --server build --time-limit 45s
  ```

### Seeded Data Used

`bombadil/run.mjs` creates a real active review guide via `POST /api/review-requests` linked to `"Homepage mockup proof"` for synthetic guest `reviewer@bombadil.test`, then launches Bombadil unauthenticated directly at the generated `/join/:token` URL.

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors`, `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **RG01** | `rg01_guestNeverSeesWorkspaceNav` | Every state (privacy boundary) | Unauthenticated guest NEVER sees `.primary-nav` workspace navigation links. | Internal workspace nav leaks onto `/join/:token` or `/files/:id?review=...`. |
| **RG02** | `rg02_guideListsReviewableItems` | On `/join/:token` | Renders `"Help improve Storefront"` heading and at least one reviewable file link. | Active review guide renders empty list or missing project heading. |
| **RG03** | `rg03_openingGuideFileOpensReviewViewer` | Open an uploaded file link from the guide | Within **4s**, enters `/files/:id?review=...` with the guest `form.review-form` mounted. | Review file link returns 410/401 or omits the feedback form. |
| **RG04** | `rg04_separateToggleUpdatesSubmitMode` | On `/files/:id?review=...` with `separateIssue` toggled | Checking `"Add as a separate issue"` switches submit button to `"Submit issue"`; unchecking allows `"Add comment"` (proof comment mode). | Toggling separate issue leaves misleading `"Add comment"` label. |
| **RG05** | `rg05_validGuestSubmissionShowsConfirmation` | Valid guest form + click `Add comment` / `Submit issue` | Within **5s**, displays confirmation `[role="status"]` notice and clears summary & details fields. | Guest submission errors out or leaves stale summary text behind. |

### Actions

- Reads the guide's uploaded file `href` (since `PageLink` uses `target="_blank"`) and opens it in the active tracked tab, fills guest Summary / Details / Email, toggles `"Add as a separate issue"` and `"Require changes on this proof"`, submits valid feedback (capped at 5 submissions per run), zooms in/out, navigates `Back` to the guide, reloads, paces (450ms), scrolls, and resizes viewports.
