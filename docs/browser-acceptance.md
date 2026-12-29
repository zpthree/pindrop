# Browser acceptance

Run portal browser checks with an isolated MongoDB instance, a temporary browser profile, and local file mail. Install Playwright with Chromium and its system dependencies. Leave ports 5175 and 5176 free.

```sh
xvfb-run -a node scripts/browser-acceptance.mjs
```

Set `PLAYWRIGHT_PATH` to the Playwright entry module if it is installed outside the project. To also exercise an external unpacked Chrome extension (built for `APP_ORIGIN=http://localhost:5175` with Xvfb, xauth, and xdotool installed), pass `EXTENSION_DIST=/path/to/extension/dist`.

The headed check signs in with a magic link and an email code, creates a project and an issue, changes and clears a due date, checks the agent summary copy flow with and without clipboard access, posts a Markdown comment, reloads the detail page, and measures layout at four viewport widths. When `EXTENSION_DIST` is set, the extension check signs in through Settings, uses the keyboard shortcut on a local fixture, submits a pin, and verifies screenshot recapture before signing out.

Find the latest run in `.data/browser-acceptance/report.md` and screenshots in `.data/browser-acceptance/screenshots/`. The script uses synthetic accounts.
