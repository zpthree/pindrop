# Bounded real-browser acceptance

- **PASSED** Synthetic magic-link browser login — {}
- **PASSED** Fresh email code login after magic-link sign out — {}
- **PASSED** Project and report created through UI; reload durable detail — {"projectId":"6aeb45cd89f9f51477452f35","reportId":"6aeb45cd89f9f51477452f36"}
- **PASSED** Comment status assignee and combined filters via UI — {}
- **PASSED** Responsive desktop and mobile measured overflow — {"widths":[{"width":1440,"client":1440,"scroll":1440},{"width":1000,"client":1000,"scroll":1000},{"width":700,"client":700,"scroll":700},{"width":390,"client":390,"scroll":390}]}
- **SKIPPED** Extension toolbar scenarios — {"reason":"PORTAL_ONLY=true; extension was not exercised."}

## Scope and evidence
Real headed Chromium, isolated real mongod; extension scope is recorded per scenario, synthetic admin@example.test, local private file mail. No external email or production mutation. Portal 5175 and fixture 5176 only; intended preview 5173 untouched. Screenshots: `.data/browser-acceptance/screenshots/`. Raw structured evidence: `.data/browser-acceptance/run.json`. No auth links, cookies, pairing codes, tokens, browser profiles, traces or HARs retained.

## Cleanup
{
  "browserClosed": true,
  "appStopped": true,
  "fixtureStopped": true,
  "databaseDropped": true,
  "mongoStopped": true,
  "ownMailDeleted": true,
  "profileDeleted": true
}

## Browser exceptions
[]

## Reproduce
Install Playwright (`playwright`) and its Chromium/dependencies (optionally set `PLAYWRIGHT_PATH` to a custom Playwright entry module). From repository root run `PORTAL_ONLY=true xvfb-run -a node scripts/browser-acceptance.mjs` for bounded portal checks; omit PORTAL_ONLY for extension checks. Ports 5175 and 5176 must be free. Uses already-built extension/dist, does not rebuild or publish.

## Verified follow-up: text controls and email codes

Run: 2026-11-04T14:48:39.558Z through 2026-11-04T14:48:48.417Z. All five portal scenario groups passed; extension toolbar scenarios explicitly skipped. Both magic-link and code login used isolated real Mongo, synthetic identities, local private mail. Code entry is constrained to exactly six digits; browser regression caught Svelte interpreting unescaped `{6}` in the pattern attribute, fixed with a literal expression and rerun successfully.

Screenshot evidence includes empty code entry at 390px (`email-code-390.png`), authenticated desktop/mobile lists, and desktop/mobile text Close controls (`desktop-detail.png`, `mobile-detail.png`). Images were visually inspected with no overlapping/clipped buttons. Native select options may truncate at narrow widths; controls remain usable. No credentials appear in images.

Independent post-Codex verification: `npm test` 22 passed/0 failed; `npm run check` 0 errors/0 warnings; `npm run build` portal and extension passed; `npm run test:http` passed. Real Mongo tests cover hash-only storage, normalized email scope, expiry, five-attempt persistent lockout, concurrent code/link single winner, resends/concurrent issue, legacy link support, API privacy, cookie security, domain gate, same-origin and IP/email limits.

Real staging Mailpit delivery verified both an inert nonfunctional link and inert code in the same tagged message, with SMTP patched to throw. The verifier deleted only its own message and read back HTTP 404; existing captured messages were not inspected or deleted.

Prior extension-toolbar harness limitation remains: real popup not exposed as a Playwright page. No sender trust was weakened; this change verified extension text controls by source AST/literal regression and successful build, not real toolbar interaction.
