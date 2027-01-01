# Phase 4 Bombadil Specifications: Notifications, Settings & Workspace Admin

Phase 4 covers user notifications, personal/org settings (profile, appearance, email notifications, white-labeling, reviews), API & MCP access screens, storage inspection, and supporting redirect/changelog routes.

---

## 1. Notifications & Settings (`notifications-and-settings`)

- **Spec file:** [bombadil/specs/notifications-and-settings.spec.ts](../../../bombadil/specs/notifications-and-settings.spec.ts)
- **Start URL:** `/notifications` (authenticated as admin)
- **Routes explored:** `/notifications`, `/settings/profile`, `/settings/appearance`, `/settings/email-notifications`, `/settings/white-labeling`, `/settings/reviews`
- **Manual run:**
  ```sh
  npm run test:bombadil:notifications-and-settings
  npm run test:bombadil:notifications-and-settings -- --server build --time-limit 45s
  ```

### Seeded Data Used

`Sam Teammate` assigns `"Checkout spacing and task list review"` to `Alex Admin` and posts a comment mentioning `@alex`, creating genuine unread `assignment` and `mention` notifications in MongoDB before exploration begins.

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors`, `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **NS01** | `ns01_unreadCountNeverNegative` | Every state | Both the Unread tab counter and notification bell counter are always `>= 0`. | Repeated toggling produces `-1`. |
| **NS02** | `ns02_toggleReadUpdatesUnreadCount` | Click `Mark read` or `Mark unread` on `/notifications` | Within **4s**, `unreadTabCount` decrements by `1` on `Mark read` and increments by `1` on `Mark unread`. | Marking a row read leaves unread badge unchanged. |
| **NS03** | `ns03_markAllReadClearsUnreadCount` | Click `Mark all as read` while `unreadTabCount > 0` | Within **4s**, `unreadTabCount` becomes `0`. | Some notifications remain unread after `Mark all as read`. |
| **NS04** | `ns04_profileUpdateSaves` | Valid profile fields on `/settings/profile` + click `Update profile` | Within **4s**, displays `"Profile saved."`. | Profile form fails to save or shows no confirmation. |
| **NS05** | `ns05_brandingUpdateSaves` | Valid app name / preset color on `/settings/white-labeling` + click `Save branding` | Within **4s**, displays `"Branding saved."`. | Branding update fails or silently ignores color preset selection. |

### Actions

- Switches notification filter tabs (`All`, `Unread`, `Mentions`, `Assignments`, `New issues`), toggles `Mark read` / `Mark unread`, clicks `Mark all as read`; navigates across `/settings/profile`, `/settings/appearance`, `/settings/email-notifications`, `/settings/white-labeling`, and `/settings/reviews`; edits & saves profile names, selects theme cards, toggles email notification checkboxes, edits app name & clicks branding color swatches (capped at 4 branding saves to stay well below the 30/hr limit), reloads, paces (400ms), scrolls, and resizes viewports.

---

## 2. API Access, MCP Access, Storage & Supporting Routes (`workspace-admin`)

- **Spec file:** [bombadil/specs/workspace-admin.spec.ts](../../../bombadil/specs/workspace-admin.spec.ts)
- **Start URL:** `/settings/api-access` (authenticated as admin)
- **Routes explored:** `/settings/api-access`, `/settings/mcp-access`, `/storage`, `/changelog`, `/inbox` (redirect check)
- **Manual run:**
  ```sh
  npm run test:bombadil:workspace-admin
  npm run test:bombadil:workspace-admin -- --server build --time-limit 45s
  ```

### Expectations (Properties)

Includes built-in `G01`–`G04`, `g03_noUnexpectedApiHttpErrors`, `g05_noHorizontalOverflow`, `g06_primaryControlsReachable`, plus:

| ID | Exported Symbol | Trigger / Scope | Required Observation | Example Failure |
|---|---|---|---|---|
| **WA01** | `wa01_creatingAndDismissingApiKey` | Non-blank key name on `/settings/api-access` + click `Create API key`, or click `Dismiss key` | Within **4s**, reveals the one-time token region (`aria-label="Newly created API key"`) and clears the key name input; `Dismiss key` hides the token region within **2s**. | Created key token is not displayed, or `Dismiss key` leaves the secret on screen. |
| **WA02** | `wa02_mcpSetupAgreesWithSelectedApp` | Click an MCP chat app option (`Claude`, `Codex`, `Google Gemini`, `Claude Code`, `T3 Code`, `Other`) on `/settings/mcp-access` | Within **2s**, the setup group `aria-label` matches `<SelectedApp> setup`. | Selecting `Codex` continues displaying `Claude setup`. |
| **WA03** | `wa03_storageBreakdownRendersCleanly` | Visiting `/storage` | Displays `"total content"` overview heading and both breakdown tables (`Files and screenshots` and `Other content`). | Storage page crashes or omits breakdown tables. |
| **WA04** | `wa04_inboxRedirectsToIssues` | Navigating to legacy `/inbox` | Redirects cleanly away from `/inbox` (to `/issues`) with zero HTTP/JS errors. | Legacy `/inbox` route returns 404 or stays stuck on `/inbox`. |

### Actions & Safety Boundaries

- Creates & dismisses scoped API keys (capped at 4 creations per run to stay well below the 20/hr rate limit); switches across all 6 MCP chat app setup guides; switches `/storage` cleanup tabs (`Issues`, `Proofs`, `Projects`) and sort direction (`Largest first` / `Smallest first`) **without executing destructive deletions**; verifies `/inbox` redirect and `/changelog`; reloads, paces (400ms), scrolls, and resizes viewports.
