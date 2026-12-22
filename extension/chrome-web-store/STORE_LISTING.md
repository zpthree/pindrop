# pindrop — Chrome Web Store Submission Guide

Everything needed to publish the **pindrop** Chrome extension for `https://app.usepindrop.com/` is in this folder (`/home/zach/code/extension/chrome-web-store/`).

---

## 1. Upload Package

- **ZIP file to upload:** `pindrop-chrome-web-store.zip` (version `0.4.1`)
- **Configured API origin:** `https://app.usepindrop.com` (`VITE_PORTAL_ORIGIN` and `host_permissions`)
- **Configured marketing/legal origin:** `https://usepindrop.com` (`VITE_SITE_ORIGIN`, used for the Privacy Policy link)
- **Manifest `"key"` field:** Removed for Chrome Web Store packaging (CWS manages the extension key automatically).
- **Rebuild command:** `APP_ORIGIN=https://app.usepindrop.com SITE_ORIGIN=https://usepindrop.com npm run build:extension && APP_ORIGIN=https://app.usepindrop.com node scripts/package-extension.mjs --store`

> **Important server note for `app.usepindrop.com`:**
> Make sure your `pindrop-cloud/.env` sets `CHROME_EXTENSION_IDS=aopnpokomijaodekmkmgiplpbpablgda` so `https://app.usepindrop.com` allows requests from the published Chrome Web Store extension.

---

## 2. Visual Assets (Ready to Upload)

| Asset | File | Dimensions | Format |
| --- | --- | --- | --- |
| **Store Icon (Required)** | `store-icon-128.png` | `128 × 128` (`96 × 96` art + `16px` padding) | 32-bit PNG (alpha) |
| **Screenshot 1 (Required)** | `screenshot-1-drop-pin.png` | `1280 × 800` | 24-bit PNG (no alpha) |
| **Screenshot 2** | `screenshot-2-comments-mentions.png` | `1280 × 800` | 24-bit PNG (no alpha) |
| **Screenshot 3** | `screenshot-4-settings-theme.png` | `1280 × 800` | 24-bit PNG (no alpha) |
| **Small Promo Tile (Required for discovery)** | `promo-small-440x280.png` | `440 × 280` | 24-bit PNG (no alpha) |
| **Marquee Promo Tile (Optional / Featured)** | `promo-marquee-1400x560.png` | `1400 × 560` | 24-bit PNG (no alpha) |
| **High-Res Logo (Extra / Press / Marketing)** | `logo-512.png` | `512 × 512` | 32-bit PNG (alpha) |
| **Horizontal Wordmark (Extra / Docs)** | `logo-wordmark-1200x360.png` | `1200 × 360` | 32-bit PNG (alpha) |

---

## 3. Store Listing Copy

### Extension Name
```
pindrop · Internal feedback
```

### Short Summary (max 132 characters — currently 78)
```
Capture contextual feedback with optional automatic activation on any website.
```

### Detailed Description
```
pindrop is the visual feedback inbox for product, design, and engineering teams. With the pindrop Chrome extension, you can pin feedback directly onto live websites and sync every report straight to your team’s workspace at usepindrop.com.

KEY FEATURES

• Drop element-anchored pins anywhere
Click a specific button, heading, or drag across a region on any webpage. Pins stay anchored to the exact DOM element so teammates immediately see what you mean.

• One-click visible-tab screenshots
Select “Capture & submit” to scroll the pin into view and attach a screenshot of the visible tab. Open a saved pin and select “Update screenshot” to show progress. Your team can compare all versions in the inbox.

• Review threads, @mentions, and status in context
Open saved pins right on the live page to read details, reply to teammates with @mentions, and jump straight to the full report in your pindrop inbox.

• Keyboard shortcut & adaptive themes
Start pinning on any tab with Ctrl+Shift+Y (Command+Shift+Y on Mac), or customize the shortcut in Chrome. Choose Auto, Light, or Dark appearance to match your workflow.

• Opt-in automatic activation
Automatic activation is off by default. Use the extension strictly on demand per tab, or turn on “Active by default” in Settings to automatically surface existing pins as you browse.

REQUIREMENTS
Requires a pindrop account at https://usepindrop.com/.

PRIVACY
We do not sell user data or use it for advertising. Read our full Chrome Extension Privacy Policy at https://usepindrop.com/chrome-extension-privacy.
```

### Category & URLs
- **Category:** Productivity *(alternative: Developer Tools)*
- **Language:** English (United States)
- **Official URL / Homepage:** `https://usepindrop.com/`
- **Support URL:** `https://zachpatrick.com/contact`
- **Privacy Policy URL:** `https://usepindrop.com/chrome-extension-privacy`

---

## 4. Privacy Practices & Reviewer Q&A (Chrome Developer Dashboard)

### Single Purpose Description
```
pindrop enables signed-in workspace members to place contextual feedback pins, attach screenshots, and view or discuss team feedback reports directly on websites, synced with their pindrop workspace at usepindrop.com.
```

### Permission Justifications

- **`activeTab`**
  > Grants temporary access to the active tab when the user clicks the pindrop toolbar icon or triggers the pinning keyboard shortcut (`Ctrl+Shift+Y` / `Command+Shift+Y`), allowing pindrop to inject the feedback toolbar/pin overlay and capture a visible-tab screenshot when the user selects "Capture & submit", "Add screenshot" or "Update screenshot".

- **`scripting`**
  > Used to inject the extension’s content script (`content.js`) into tabs where the user activates pindrop (or into sites when the user explicitly opts in to automatic activation) so pins, area selections, and feedback popovers can render in an isolated closed Shadow DOM.

- **`storage`**
  > Stores the user’s extension authentication token and account ID in `chrome.storage.local` (restricted to `TRUSTED_CONTEXTS`), user preferences (theme and automatic activation), and short-lived session state (`chrome.storage.session`) for open feedback tabs and sign-in nonces.

- **`tabs`**
  > Used to open and monitor the extension’s sign-in callback tab (`/auth/extension-callback`) to complete authentication safely within 15 minutes and read tab URLs to match saved feedback reports for the active project.

- **Host permissions (`https://app.usepindrop.com/*`)**
  > Allows the background service worker to authenticate and communicate with the pindrop API at `https://app.usepindrop.com/api/*` to load projects, fetch saved pins, submit new feedback reports, and post comments.

- **Optional host permissions (`https://*/*`, `http://*/*`)**
  > Not requested on install. Requested only when the user explicitly turns on "Active by default" in extension settings (to automatically show saved pins on visited websites).

### Remote Code Declaration
- **Are you using remote code?** **No, I am not using remote code.**
- *Explanation (if asked):* All JavaScript, CSS, and fonts are bundled locally inside the extension package. No remote scripts are loaded or evaluated.

### Data Usage Checkboxes
Check the following categories that the extension handles:
- [x] **Personally identifiable information** — Account name/username (if updated in extension profile settings) and email address used during sign-in on `usepindrop.com`.
- [x] **Authentication information** — Stores a 7-day extension bearer token and user ID in trusted extension storage (`TRUSTED_CONTEXTS`) to authenticate API calls without sending web session cookies.
- [x] **Web history** — Reads tab URLs to match existing feedback pins (sends site origin on lookup; sends full page URL only when the user explicitly submits a feedback report).
- [x] **Website content** — When the user clicks "Capture & submit", sends a visible-tab screenshot, pin coordinates, element selector, viewport dimensions, scroll position, and up to 120 characters of the pinned element’s text. Choosing "Add screenshot" or "Update screenshot" on a saved pin shares a new image of the visible tab and retains earlier versions.

Leave **unchecked**:
- [ ] Health information
- [ ] Financial and payment information
- [ ] Personal communications
- [ ] Location
- [ ] User activity (no passive keystroke, click, or browsing telemetry)

### Limited Use Certifications
Check all three certification boxes:
- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item’s single purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

---

## 5. Reviewer Testing Instructions (Optional Field in CWS Dashboard)

If Chrome Web Store reviewers request test instructions for sign-in-gated features, you can paste this into the **Test instructions** box (along with a reviewer test account if you create one on `app.usepindrop.com`):

```
1. Install the extension and click the pindrop toolbar icon (or right-click -> Options) to open Settings.
2. Click "Sign in" to open https://app.usepindrop.com/auth/extension-callback and sign in with a pindrop account.
3. Visit any webpage, click the pindrop toolbar icon (or press Ctrl+Shift+Y / Cmd+Shift+Y) to open the floating toolbar.
4. Click "Drop pin", click any element on the page, enter a title, and click "Capture & submit" to save a feedback pin with a screenshot.
5. Click "Show pins" to view saved pins on the page, click a pin to open its comment thread, or open Settings to adjust Appearance (Auto/Light/Dark) and optional Automatic activation.
```
