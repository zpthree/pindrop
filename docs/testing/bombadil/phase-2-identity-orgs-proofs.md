# Phase 2 Bombadil Specifications: Identity, Organizations & Proofs

Phase 2 covers unauthenticated authentication/public routes, workspace projects/organization settings/profiles, and the proofs review workflow across three specifications.

---

## 1. Public Auth, Onboarding & Changelog (`auth-public`)

- **Spec file:** [bombadil/specs/auth-public.spec.ts](../../../bombadil/specs/auth-public.spec.ts)
- **Start URL:** `/login` (**unauthenticated** — no session cookie attached)
- **Manual run:**
  ```sh
  npm run test:bombadil:auth-public
  npm run test:bombadil:auth-public -- --server build --time-limit 45s
  ```

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors` (permitting intentional `400`/`401` on `/api/auth/code`, `/api/auth/request`, and `/api/access-requests`), `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger | Required Observation | Example Failure |
|---|---|---|---|---|
| **A01** | `a01_requestingCodeTransitionsToCodeStep` | Valid email on `/login` + click `Send sign-in code` | Within **4s**, transitions to the 6-digit numeric code step (`#sign-in[inputmode="numeric"]`) with a `[role="status"]` message. | Clicking submit stays on email form or shows an error for valid email. |
| **A02** | `a02_invalidCodeRejectedWithAlert` | Wrong 6-digit code (`000000`, `123456`, `999999`) + click `Sign in` | Within **4s**, stays on `/login`, renders `[role="alert"]`, and does not authenticate. | Invalid code redirects into the workspace or fails silently without an alert. |
| **A03** | `a03_changeEmailReturnsToEmailStep` | Click `Change email` on code step | Within **2s**, returns to the email input step with cleared input and cleared alert. | Previous error alert remains visible after switching emails. |
| **A04** | `a04_requestAccessShowsConfirmation` | Valid email on `/request-access` + click `Request access` | Within **4s**, renders `[role="status"]` containing `"Request received"`. | Form fails or does not confirm receipt. |
| **A05** | `a05_changelogRendersCleanly` | Visiting `/changelog` | Renders non-empty page heading without horizontal overflow across all viewports. | Public changelog crashes or overflows on narrow mobile screens. |

### Actions & Rate-Limit Safeguards

- Fills valid (`admin@bombadil.test`, `visitor@bombadil.test`, `newteam@bombadil.test`) and HTML5-invalid emails (`not-an-email`, `bad-email`).
- Submits forms, tests wrong 6-digit codes, clicks `Change email`, navigates between `/login`, `/request-access`, and `/changelog`, toggles the public `ThemeSwitcher`, reloads, scrolls, and resizes viewports.
- Caps `POST /api/auth/request` + `POST /api/access-requests` at 4 per run with 500ms pacing so exploration respects Pindrop's real auth rate limits.

---

## 2. Projects, Organization Settings & User Profiles (`projects-and-profiles`)

- **Spec file:** [bombadil/specs/projects-and-profiles.spec.ts](../../../bombadil/specs/projects-and-profiles.spec.ts)
- **Start URL:** `/projects` (authenticated as admin)
- **Manual run:**
  ```sh
  npm run test:bombadil:projects-and-profiles
  npm run test:bombadil:projects-and-profiles -- --server build --time-limit 45s
  ```

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors` (permitting intentional `400` on whitespace-only `POST /api/projects`), `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger | Required Observation | Example Failure |
|---|---|---|---|---|
| **P01** | `p01_creatingProjectAddsRow` | Non-blank name in `New project` dialog + click `Create project` | Within **4s**, dialog closes, `projectCount` increases by `+1`, and trimmed name appears in table. | `"  Mobile App  "` saves untrimmed or fails to appear without reload. |
| **P02** | `p02_whitespaceProjectNameRejected` | Whitespace-only name (`"   "`) + click `Create project` | Within **4s**, dialog stays open, renders `p.error[role="alert"]`, and leaves `projectCount` unchanged. | Whitespace project is created or silently fails without error alert. |
| **P03** | `p03_closingNewProjectDialogCreatesNoRow` | Click `Close` in `New project` dialog | Within **2s**, dialog closes with `projectCount` unchanged. | Closing dialog submits draft. |
| **P05** | `p05_orgRenameSaves` | Changed org name on `/settings/organization` + click `Save name` | Within **4s**, displays `"Organization name saved."`. | Rename fails or shows no confirmation. |
| **P06** | `p06_sessionDurationSaves` | Changed session duration (`7`, `14`, `30`, `unlimited`) + click `Save session duration` | Within **4s**, displays `"Session duration saved."`. | Session duration select fails to save. |
| **P07** | `p07_userProfileRendersSummary` | Any visited `/users/:id` route | Displays non-empty user heading and role/project/issue count summary. | Profile page crashes or omits project/issue counts. |

### Actions & Rate-Limit Safeguards

- Opens `"New project"` modal (capped at 5 total projects per run to stay well below the 20/hr rate limit), enters normal, padded, and whitespace-only names, submits or closes, opens `"Visitor issues"` popovers and toggles visitor settings, switches between `/projects`, `/settings/organization`, and `/users/:id` links, renames organization, updates session duration, reloads, paces (400ms), scrolls, and resizes viewports.

---

## 3. Proofs Workflow (`proofs`)

- **Spec file:** [bombadil/specs/proofs.spec.ts](../../../bombadil/specs/proofs.spec.ts)
- **Start URL:** `/proofs` (authenticated as admin)
- **Manual run:**
  ```sh
  npm run test:bombadil:proofs
  npm run test:bombadil:proofs -- --server build --time-limit 45s
  ```

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors` (permitting intentional `400` on invalid `ftp://` proof URLs and expected `409` on resolve conflicts), `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger | Required Observation | Example Failure |
|---|---|---|---|---|
| **PR01** | `pr01_creatingProofOpensDetail` | Valid title + HTTP(S) URL in `New proof` modal + click `Create proof` | Within **5s**, dialog closes and navigates to `/proofs/:id` displaying the created title. | Proof creation leaves modal stuck or shows wrong heading. |
| **PR02** | `pr02_invalidProofUrlRejected` | `ftp://` URL in `New proof` modal + click `Create proof` | Within **4s**, modal stays open and displays `p.error[role="alert"]`. | Disallowed protocol is accepted or fails silently. |
| **PR03** | `pr03_openingProofRowDisplaysMatchingTitle` | Click proof row link on `/proofs` | Within **4s**, opens matching `/proofs/:id` with matching `<h1>` title (unless superseded by another click/filter). | Clicking proof opens wrong proof record. |
| **PR04** | `pr04_proofCommentAddsMessage` | Non-blank comment on `/proofs/:id` + click `Comment` | Within **5s**, `commentCount` increments by `+1` and composer clears. | Proof comment fails to append or leaves composer dirty. |
| **PR05** | `pr05_proofDetailSurvivesReload` | Browser `Reload` on `/proofs/:id` | Within **5s**, reloaded page preserves `proofId`, `detailHeading`, `detailStatus`, and `commentCount`. | Status or comment disappears on reload. |

### Actions & Rate-Limit Safeguards

- Creates new proofs (capped at 5 total proofs per run to stay well below 30/hr), tests `ftp://` rejection & recovery, closes dialog, filters `/proofs` by status & resets, opens seeded and newly created proofs, updates enabled proof statuses, posts comments, navigates back via `Proofs` nav link, reloads, paces (400ms), scrolls, and resizes viewports.
