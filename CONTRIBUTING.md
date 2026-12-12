# Contributing to pindrop

Start with the [local setup](README.md#run-locally). Use Node.js 22.17 or newer and npm. If you use nvm, run `nvm install` from the repository root to select the version in `.nvmrc`.

## Where to make a change

| Area | Files |
| --- | --- |
| Pages, layouts, and HTTP endpoints | [src/routes](src/routes) |
| Shared components and inbox UI | [src/lib](src/lib) and [src/lib/app](src/lib/app) |
| MongoDB, authorization, mail, and integrations | [src/lib/server](src/lib/server) |
| Chrome extension | [extension/src](extension/src) |
| Automated tests and local checks | [tests](tests) and [scripts](scripts) |

## Verify your change

Add a regression test for a bug or a behavioral test for a feature. Run the relevant tests while you work. For example, `npx tsx --test tests/mailpit.test.ts` checks mail routing without sending real email.

Run the following checks before submitting a change.

```sh
npm run check
npm test
npm run test:http
npm run build
npm run build:extension
```

The tests start temporary MongoDB instances and local web servers. Allow the first MongoDB download and leave port 5174 free for the HTTP check. That check signs in with local file mail, creates feedback, restarts the app, and checks that the session, comments, and screenshot survived.

For proxy configuration changes, run `node scripts/proxy-check.mjs` after building. It starts the production adapter on port 5198 and routes two local clients through a temporary forwarding proxy.

For OAuth, MCP or deployment changes, run `npm run test:production` to build and test the Node adapter, proxy and MCP server. Run browser checks separately from `npm test` because Vite locks each test server to this checkout. For a browser check of the organization flow, run `node scripts/organizations-browser-check.mjs` with Playwright and Chromium installed. Set `PLAYWRIGHT_PATH` if the Playwright module is outside the checkout.

## Send a pull request

Explain the problem, how to reproduce it, and which checks you ran. Include screenshots for visible changes using synthetic data. Update the relevant guide for changes to configuration or user workflows. Include the lockfile when dependencies change.

Keep local configuration, mail captures, databases, and generated builds out of commits. For a potential vulnerability, use the [private reporting process](SECURITY.md).
