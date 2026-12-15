# Browser acceptance

Run the portal and unpacked Chrome extension together with an isolated MongoDB instance, a temporary browser profile, and local file mail. Install Playwright with Chromium and its system dependencies. On Linux, install Xvfb, xauth, and xdotool for the headed keyboard shortcut test. Leave ports 5175 and 5176 free.

```sh
APP_ORIGIN=http://localhost:5175 npm run build:extension
xvfb-run -a node scripts/browser-acceptance.mjs
node scripts/extension-ui-acceptance.mjs
npm run build:extension
```

The last command restores the extension package for your configured portal. Set `PLAYWRIGHT_PATH` to the Playwright entry module if it is installed outside the project. Set `PORTAL_ONLY=true` for a portal-only run.

The headed check signs in with a magic link and an email code, creates a project and feedback, posts a Markdown comment, reloads the detail page, and measures layout at four viewport widths. The extension check signs in through Settings, uses the keyboard shortcut on a local fixture, and submits a pin. It moves the pinned button, updates the screenshot, and verifies both PNGs and their pin coordinates before signing out. The separate UI checks cover modal interactions, pin placement, refresh failures, the toolbar, and local file review. Some UI scenarios use simulated API responses.

Find the latest run in `.data/browser-acceptance/report.md` and screenshots in `.data/browser-acceptance/screenshots/`. The scripts use synthetic accounts and do not publish the extension.
