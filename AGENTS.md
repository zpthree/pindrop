# Agent Instructions

## Environment & baseline checks

- **Node.js:** Use Node 22 (`>=22.17.0`, see `.nvmrc`).
- Always run typechecking and a production build after code changes:
  ```sh
  npm run check
  npm run build
  ```

## Testing policy

This repository does **not** use unit tests, unless explicit instructions are given to do so. All automated verification is done through **Playwright end-to-end (E2E) tests** and **Bombadil property-based tests** running against the real application.

### Rules
1. **No unit tests.** Do not add `*.test.ts` unit tests, mocked module/store tests, or ad-hoc check scripts under `scripts/`.
2. **Test against the real stack.** Exercise the live SvelteKit app (UI, routes, HTTP/API endpoints, auth, and persistence) backed by a real MongoDB instance (e.g., isolated `mongodb-memory-server` with isolated local file mail / capture) — avoid mocking internal app modules.
3. **Playwright for deterministic E2E flows.** Cover critical user journeys, permissions/access boundaries, forms, persistence across reloads/restarts, and responsive/UI behavior feature by feature and page by page.
4. **Bombadil for property-based testing.** Define specifications, actions, and invariants to explore pages and workflows and catch unexpected states, console/page errors, broken layouts, or violated invariants.
5. **Keep tests in sync with changes.** Whenever you add or modify a feature or page, add or update the corresponding Playwright E2E tests and/or Bombadil properties rather than adding unit tests.

### Test commands & layout

- `bombadil/fixtures.json` — Shared synthetic seed data (admin & teammate accounts, projects, active URL proof, 2-revision uploaded PNG proof, multi-status issues, notifications, and active review guide).
- `bombadil/lib/common.ts` — Shared Bombadil extractors, click/reachability helpers, API telemetry, think-time pacing, and responsive viewport actions.
- `bombadil/run.mjs` — Boots an isolated real SvelteKit server (`--server dev` or `--server build`) + `mongodb-memory-server` + temp file mail, seeds synthetic data over HTTP, executes Bombadil, and runs per-property coverage reporting. Traces and Markdown coverage reports are saved under `.data/bombadil/` (gitignored).
- `bombadil/run-all.mjs` — Runs all 10 Bombadil specs across Phases 1–4 (or `--phase 1|2|3|4`) with an aggregated summary table.
- `bombadil/report.mjs` — Parses Bombadil binary traces (`bombadil trace --json`) and reports per-property coverage (`Passed`, `Failed`, `Not reached`, `Inconclusive`) for all 10 specs.
- `bombadil/specs/` — 10 Bombadil TypeScript property-based specifications across all 4 phases:
  - Phase 1: `create-issues.spec.ts`, `browse-issues.spec.ts`, `issue-detail.spec.ts`
  - Phase 2: `auth-public.spec.ts`, `projects-and-profiles.spec.ts`, `proofs.spec.ts`
  - Phase 3: `file-viewer.spec.ts`, `review-guides-guest.spec.ts`
  - Phase 4: `notifications-and-settings.spec.ts`, `workspace-admin.spec.ts`
- `docs/testing/bombadil.md` & `docs/testing/bombadil/*.md` — Comprehensive documentation of expectations, actions, coverage reporting, and manual execution across all 4 phases.
- Commands:
  ```sh
  # Run the entire 10-spec Bombadil suite against the compiled build
  npm run build && npm run test:bombadil:all -- --server build --time-limit 30s

  # Run a single phase (1, 2, 3, or 4)
  npm run test:bombadil:all -- --phase 1 --server build --time-limit 30s

  # Run individual workflow specs (default 30s, headless)
  npm run test:bombadil:create-issues
  npm run test:bombadil:browse-issues
  npm run test:bombadil:issue-detail
  npm run test:bombadil:auth-public
  npm run test:bombadil:projects-and-profiles
  npm run test:bombadil:proofs
  npm run test:bombadil:file-viewer
  npm run test:bombadil:review-guides-guest
  npm run test:bombadil:notifications-and-settings
  npm run test:bombadil:workspace-admin

  # Multi-run fuzz campaign (2m total, 30s per run) with aggregated coverage report
  npm run test:bombadil:create-issues:fuzz -- --server build --require-coverage

  # Re-run coverage analysis on existing trace files
  npm run test:bombadil:report -- .data/bombadil/<trace>.bin
  ```
- Playwright E2E harness will be added alongside Bombadil incrementally; update this section as new specs and commands are added.

## Repository layout & hygiene

- `src/routes/` — SvelteKit pages, layouts, and HTTP/API/MCP/OAuth endpoints
- `src/lib/` & `src/lib/app/` — Shared UI components and client helpers
- `src/lib/server/` — MongoDB store, auth, mail, storage, and server integrations
- `scripts/` — Non-test runtime and local preview scripts only (`init-mongo.js`, `preview.mjs`)
- Never commit `.env`, `.data/`, `.private-mail/`, `build/`, or real credentials/tokens/emails; always use synthetic test accounts (`*.test`) and isolated mail capture.
