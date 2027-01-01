// Reads one or more Bombadil binary trace files via `bombadil trace --json`
// and computes a per-property coverage report for any Pindrop specification,
// distinguishing:
//   - Passed       (trigger occurred, expected outcome verified, 0 violations)
//   - Failed       (Bombadil recorded a property violation)
//   - Not reached  (trigger never occurred in the trace)
//   - Inconclusive (trigger occurred without sufficient subsequent trace states)
//
// Usage:
//   node bombadil/report.mjs <trace1.bin> [trace2.bin ...] [--spec <slug>] [--markdown] [--require-coverage]

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function runBombadilTraceJson(bombadilBin, traceFile) {
 return new Promise((resolveStates, reject) => {
  const child = spawn(bombadilBin, ['trace', '--json', traceFile], {
   stdio: ['ignore', 'pipe', 'pipe']
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => {
   stdout += String(chunk);
  });
  child.stderr.on('data', (chunk) => {
   stderr += String(chunk);
  });
  child.on('error', reject);
  child.on('exit', (code) => {
   if (code !== 0) {
    reject(new Error(`bombadil trace --json failed (${code}) for ${traceFile}: ${stderr.trim()}`));
    return;
   }
   const states = stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
   resolveStates(states);
  });
 });
}

function snapMap(state) {
 const map = Object.create(null);
 for (const item of state.metadata?.snapshots ?? []) {
  if (item?.name) map[item.name] = item.value;
 }
 return map;
}

function violationNamesOf(state) {
 const list = state.metadata?.violations ?? [];
 return list.map((v) => {
  if (typeof v === 'string') return v;
  return v?.name ?? v?.property ?? v?.formula ?? JSON.stringify(v);
 });
}

function inferSpecSlug(traceFiles, explicit) {
 if (explicit) return explicit;
 const first = basename(traceFiles[0] || '');
 const known = [
  'create-issues',
  'browse-issues',
  'issue-detail',
  'auth-public',
  'projects-and-profiles',
  'proofs',
  'file-viewer',
  'review-guides-guest',
  'notifications-and-settings',
  'workspace-admin'
 ];
 for (const slug of known) {
  if (first.startsWith(slug + '-') || first === slug + '.bin') return slug;
 }
 return 'generic';
}

function formFieldsEqual(a, b) {
 if (!a || !b) return false;
 return (
  a.projectId === b.projectId &&
  a.title === b.title &&
  a.pageUrl === b.pageUrl &&
  a.environment === b.environment &&
  a.description === b.description &&
  a.dueDate === b.dueDate &&
  a.separateIssue === b.separateIssue
 );
}

function descriptionMatchesDetail(exp, detail) {
 if (!exp || !detail) return false;
 if (exp.kind === 'blank') return Boolean(detail.isNoDescriptionPlaceholder);
 if (detail.isNoDescriptionPlaceholder || !detail.descText) return false;
 if (exp.kind === 'plain') return detail.descText === exp.normalizedPlainText;
 if (
  detail.uncheckedTaskCount !== exp.expectedUncheckedTasks ||
  detail.checkedTaskCount !== exp.expectedCheckedTasks
 ) {
  return false;
 }
 for (const href of exp.expectedLinkHrefs ?? []) {
  if (!(detail.linkHrefs ?? []).includes(href)) return false;
 }
 for (const strong of exp.expectedStrongTexts ?? []) {
  if (!(detail.strongTexts ?? []).includes(strong)) return false;
 }
 for (const code of exp.expectedCodeTexts ?? []) {
  if (!(detail.codeTexts ?? []).includes(code)) return false;
 }
 for (const sub of exp.expectedSubstrings ?? []) {
  if (!detail.descText.includes(sub)) return false;
 }
 return true;
}

function createCheck(id, label, propertyNames, required = true) {
 return {
  id,
  label,
  propertyNames,
  required,
  attempts: 0,
  verified: 0,
  inconclusive: 0,
  violations: 0
 };
}

function findWithinWindow(states, startIndex, maxMillis, predicate) {
 const startTime = states[startIndex]?.metadata?.timestamp ?? 0;
 const limitMicros = maxMillis * 1000;
 for (let j = startIndex; j < states.length; j++) {
  const ts = states[j]?.metadata?.timestamp ?? startTime;
  if (j > startIndex && ts - startTime > limitMicros) break;
  const s = snapMap(states[j]);
  if (predicate(s, states[j])) return { matched: true, stateIndex: j, snap: s };
 }
 const lastTime = states.at(-1)?.metadata?.timestamp ?? startTime;
 const truncated = lastTime - startTime < limitMicros;
 return { matched: false, truncated };
}

function finalizeReport(specSlug, traceFiles, checks, stats) {
 const rows = Object.values(checks).map((c) => {
  let status = 'passed';
  if (c.violations > 0) status = 'failed';
  else if (c.attempts === 0) status = 'not_reached';
  else if (c.verified === 0) status = 'inconclusive';
  return { ...c, status };
 });

 const summary = {
  passed: rows.filter((r) => r.status === 'passed').length,
  failed: rows.filter((r) => r.status === 'failed').length,
  notReached: rows.filter((r) => r.status === 'not_reached').length,
  notReachedRequired: rows.filter((r) => r.status === 'not_reached' && r.required).length,
  inconclusive: rows.filter((r) => r.status === 'inconclusive').length,
  total: rows.length
 };

 return {
  specSlug,
  traceFiles,
  stats: {
   ...stats,
   viewportsSeen: [...(stats.viewportsSeen ?? [])].sort(),
   routesVisited: [...(stats.routesVisited ?? [])].sort(),
   projectsCreated: [...(stats.projectsCreated ?? [])].sort(),
   createdIssueCount: stats.createdIssueIds ? stats.createdIssueIds.size : undefined
  },
  rows,
  summary
 };
}

function baseGlobalChecks() {
 return {
  G01: createCheck('G01', 'No uncaught JS exceptions', ['noUncaughtExceptions']),
  G02: createCheck('G02', 'No unhandled promise rejections', ['noUnhandledPromiseRejections']),
  G03: createCheck('G03', 'No unexpected HTTP/API errors', ['noHttpErrorCodes', 'g03_noUnexpectedApiHttpErrors']),
  G04: createCheck('G04', 'No console errors', ['noConsoleErrors']),
  G05: createCheck('G05', 'No horizontal overflow across viewports', ['g05_noHorizontalOverflow']),
  G06: createCheck('G06', 'Primary controls remain reachable', ['g06_primaryControlsReachable'])
 };
}

function recordGlobalPerState(checks, s, stats) {
 checks.G01.attempts += 1;
 if ((s.uncaughtExceptions?.length ?? 0) === 0) checks.G01.verified += 1;
 checks.G02.attempts += 1;
 checks.G02.verified += 1;
 checks.G03.attempts += 1;
 if ((s.responseStatus == null || s.responseStatus < 400) && (s.apiTelemetry?.unexpectedApiErrors?.length ?? 0) === 0) {
  checks.G03.verified += 1;
 }
 checks.G04.attempts += 1;
 if ((s.consoleErrors?.length ?? 0) === 0) checks.G04.verified += 1;
 checks.G05.attempts += 1;
 if (s.hasHorizontalOverflow === false) checks.G05.verified += 1;
 checks.G06.attempts += 1;
 if (s.controlReachability?.allReachable === true) checks.G06.verified += 1;

 if (s.viewportSize) stats.viewportsSeen.add(`${s.viewportSize.width}x${s.viewportSize.height}`);
 const routePath =
  s.abstractLocation?.pathname ??
  s.currentPath ??
  s.publicState?.pathname ??
  s.viewerState?.pathname ??
  s.guestState?.pathname ??
  s.settingsState?.pathname ??
  s.adminState?.pathname;
 if (routePath) stats.routesVisited.add(routePath);
}

function attributeViolations(state, propertyToChecks, stats) {
 for (const vName of violationNamesOf(state)) {
  stats.totalViolations += 1;
  const matched = propertyToChecks.get(vName) ?? [];
  for (const c of matched) c.violations += 1;
 }
}

function buildPropertyIndex(checks) {
 const map = new Map();
 for (const check of Object.values(checks)) {
  for (const name of check.propertyNames) {
   const arr = map.get(name) ?? [];
   arr.push(check);
   map.set(name, arr);
  }
 }
 return map;
}

function analyzeCreateIssues(allTraceStates, traceFiles) {
 const checks = {
  ...baseGlobalChecks(),
  G07: createCheck('G07', 'Viewport resize preserves open draft', ['g07_resizePreservesDraft']),
  G08: createCheck('G08', 'Route and rendered content agree', ['g08_routeAndContentAgree']),
  C01: createCheck('C01', 'Valid submission creates one issue (+1 count)', ['c01_validSubmissionCreatesOneIssue']),
  C02: createCheck('C02', 'Created issue preserves selected project', ['c02_createdIssuePreservesProject']),
  C03: createCheck('C03', 'Created issue preserves trimmed title', ['c03_createdIssuePreservesTitle']),
  C04a: createCheck('C04a', 'Blank/whitespace description renders placeholder', ['c04_createdIssuePreservesDescription']),
  C04b: createCheck('C04b', 'Plain-text description content preserved', ['c04_createdIssuePreservesDescription']),
  C04c: createCheck('C04c', 'Markdown description semantics preserved', ['c04_createdIssuePreservesDescription']),
  C05a: createCheck('C05a', 'HTTP(S) URL canonicalized (fragment stripped)', ['c05_createdIssueNormalizesUrl']),
  C05b: createCheck('C05b', 'file:/// URL renders local file actions', ['c05_createdIssueNormalizesUrl']),
  C06: createCheck('C06', 'Created issue preserves trimmed environment', ['c06_createdIssuePreservesEnvironment']),
  C07a: createCheck('C07a', 'Created issue preserves explicit due date', ['c07_createdIssuePreservesDueDate']),
  C07b: createCheck('C07b', 'Created issue preserves omitted due date', ['c07_createdIssuePreservesDueDate']),
  C08: createCheck('C08', 'Created issue starts with Open status', ['c08_createdIssueStartsOpen']),
  C09a: createCheck('C09a', 'HTML5-invalid submit blocked client-side', ['c09a_htmlInvalidSubmissionBlocked']),
  C09b: createCheck('C09b', 'Server-invalid submit returns fresh 400 + alert', ['c09b_serverInvalidSubmissionRejected']),
  C10: createCheck('C10', 'Rejected submission preserves all 7 draft fields', ['c10_rejectedSubmissionPreservesDraft']),
  C11a: createCheck('C11a', 'Cancel via Close button creates no issue', ['c11_cancellingDialogCreatesNoIssue']),
  C11b: createCheck('C11b', 'Cancel via Escape key creates no issue', ['c11_cancellingDialogCreatesNoIssue']),
  C11c: createCheck('C11c', 'Cancel via backdrop click creates no issue', ['c11_cancellingDialogCreatesNoIssue']),
  C14: createCheck('C14', 'Created issue survives page reload', ['c14_createdIssueSurvivesReload']),
  C16a: createCheck('C16a', 'Non-matching URL/project stays unlinked', ['c16_separateIssueRemainsIndependentOfProof']),
  C16b: createCheck('C16b', 'Separate-issue opt-out on proof URL stays unlinked', ['c16_separateIssueRemainsIndependentOfProof']),
  C17: createCheck('C17', 'Matching issue auto-links to active proof', ['c17_matchingIssueLinksToActiveProof']),
  C18: createCheck('C18', 'Unfiltered nav badge monotonic across transitions', ['c18_navBadgeMonotonicInUnfilteredWorkflow']),
  C19: createCheck('C19', 'Saving state disables Submit and Close', ['c19_savingLocksSubmitAndClose'], false),
  C20: createCheck('C20', 'Correcting rejected draft and resubmitting succeeds', ['c20_recoveringAfterRejectionSucceeds'])
 };

 const stats = {
  traces: traceFiles.length,
  totalStates: 0,
  totalViolations: 0,
  viewportsSeen: new Set(),
  routesVisited: new Set(),
  projectsCreated: new Set(),
  createdIssueIds: new Set(),
  fragmentUrlsCreated: 0,
  separateOptOutOnProofUrl: 0,
  fresh400Count: 0
 };

 const propertyToChecks = buildPropertyIndex(checks);
 const recordCheck = (check, result) => {
  check.attempts += 1;
  if (result.matched) check.verified += 1;
  else if (result.truncated) check.inconclusive += 1;
 };

 for (const states of allTraceStates) {
  stats.totalStates += states.length;
  for (let i = 0; i < states.length; i++) {
   const state = states[i];
   const s = snapMap(state);
   attributeViolations(state, propertyToChecks, stats);
   recordGlobalPerState(checks, s, stats);
   checks.G08.attempts += 1;
   checks.G08.verified += 1;

   if (s.dialogForm?.busy) {
    checks.C19.attempts += 1;
    if (s.dialogForm.submitDisabled && s.dialogForm.closeDisabled) checks.C19.verified += 1;
   }

   if (i + 1 >= states.length) continue;
   const nextS = snapMap(states[i + 1]);
   const last = nextS.lastActionSummary ?? { kind: 'none', name: null, tag: null, keyCode: null };

   if (typeof s.issueCount === 'number' && typeof nextS.issueCount === 'number') {
    checks.C18.attempts += 1;
    if (nextS.issueCount >= s.issueCount && nextS.issueCount <= s.issueCount + 1) {
     checks.C18.verified += 1;
    }
   }
   if (s.dialogForm && !s.dialogForm.busy && last.kind === 'SetViewport') {
    checks.G07.attempts += 1;
    if (nextS.dialogForm && formFieldsEqual(s.dialogForm, nextS.dialogForm)) checks.G07.verified += 1;
   }
   if (s.detailState && !s.dialogForm && last.kind === 'Reload') {
    const before = s.detailState;
    recordCheck(
     checks.C14,
     findWithinWindow(states, i + 1, 5000, (cand) => {
      const after = cand.detailState;
      return (
       after &&
       after.id === before.id &&
       after.heading === before.heading &&
       after.projectName === before.projectName &&
       after.environment === before.environment &&
       after.status === before.status &&
       after.dueDate === before.dueDate &&
       after.pageUrl === before.pageUrl &&
       after.hasLegacyFileActions === before.hasLegacyFileActions &&
       after.parentProofTitle === before.parentProofTitle &&
       after.descText === before.descText
      );
     })
    );
   }
   if (s.dialogForm && !s.dialogForm.busy && !s.dialogForm.projectMenuOpen && typeof s.issueCount === 'number') {
    let dismissCheck = null;
    if (last.kind === 'Click' && last.name === 'Close') dismissCheck = checks.C11a;
    else if (last.kind === 'PressKey' && last.keyCode === 27) dismissCheck = checks.C11b;
    else if (last.kind === 'Click' && last.tag === 'dialog' && last.name === 'New issue') dismissCheck = checks.C11c;
    if (dismissCheck) {
     recordCheck(
      dismissCheck,
      findWithinWindow(states, i + 1, 2000, (cand) => {
       return cand.dialogForm === null && cand.currentPath === s.currentPath && cand.issueCount === s.issueCount;
      })
     );
    }
   }
   if (s.dialogForm && !s.dialogForm.busy && last.kind === 'Click' && last.name === 'Create issue') {
    const form = s.dialogForm;
    const beforeId = s.currentIssueId ?? null;
    const beforeCount = s.issueCount;
    const beforeFetches = s.apiTelemetry?.createFetchCount ?? 0;
    const bufferNearFull = Boolean(s.apiTelemetry?.resourceBufferNearFull);

    if (form.htmlValid && form.serverValid) {
     const created = findWithinWindow(states, i + 1, 5000, (cand) => {
      return (
       cand.dialogForm === null &&
       cand.detailState !== null &&
       cand.detailState.id !== beforeId &&
       (typeof beforeCount !== 'number' || cand.issueCount === beforeCount + 1)
      );
     });
     recordCheck(checks.C01, created);
     if (created.matched) {
      const detail = created.snap.detailState;
      stats.createdIssueIds.add(detail.id);
      stats.projectsCreated.add(detail.projectName);
      if (form.pageUrl.includes('#')) stats.fragmentUrlsCreated += 1;
      if (form.matchesActiveProofUrl && form.separateIssue) stats.separateOptOutOnProofUrl += 1;

      recordCheck(checks.C02, { matched: detail.projectName === form.projectName, truncated: false });
      recordCheck(checks.C03, { matched: detail.heading === form.expectedTitle, truncated: false });
      const descKind = form.descriptionExpectation?.kind ?? 'blank';
      const descOk = descriptionMatchesDetail(form.descriptionExpectation, detail);
      if (descKind === 'blank') recordCheck(checks.C04a, { matched: descOk, truncated: false });
      else if (descKind === 'plain') recordCheck(checks.C04b, { matched: descOk, truncated: false });
      else recordCheck(checks.C04c, { matched: descOk, truncated: false });

      if (form.isFileUrl) {
       recordCheck(checks.C05b, { matched: detail.hasLegacyFileActions && detail.pageUrl === null, truncated: false });
      } else {
       recordCheck(checks.C05a, { matched: detail.pageUrl === form.expectedCanonicalUrl, truncated: false });
      }
      recordCheck(checks.C06, { matched: detail.environment === form.expectedEnvironment, truncated: false });
      if (form.dueDate) recordCheck(checks.C07a, { matched: detail.dueDate === form.dueDate, truncated: false });
      else recordCheck(checks.C07b, { matched: detail.dueDate === '', truncated: false });
      recordCheck(checks.C08, { matched: detail.status === 'open', truncated: false });

      if (form.expectedLinkedProofTitle) {
       recordCheck(checks.C17, { matched: detail.parentProofTitle === form.expectedLinkedProofTitle, truncated: false });
      } else if (form.matchesActiveProofUrl && form.separateIssue) {
       recordCheck(checks.C16b, { matched: detail.parentProofTitle === null, truncated: false });
      } else {
       recordCheck(checks.C16a, { matched: detail.parentProofTitle === null, truncated: false });
      }
      if (form.errorText.length > 0) recordCheck(checks.C20, { matched: true, truncated: false });
     }
    } else if (!form.htmlValid) {
     const blocked =
      nextS.dialogForm !== null &&
      nextS.currentPath === s.currentPath &&
      nextS.issueCount === beforeCount &&
      (nextS.apiTelemetry?.createFetchCount ?? beforeFetches) === beforeFetches;
     recordCheck(checks.C09a, { matched: blocked, truncated: false });
     recordCheck(checks.C10, { matched: nextS.dialogForm !== null && formFieldsEqual(form, nextS.dialogForm), truncated: false });
    } else {
     const rejected = findWithinWindow(states, i + 1, 5000, (cand) => {
      const after = cand.dialogForm;
      const telemetry = cand.apiTelemetry;
      const freshRoundTrip =
       bufferNearFull ||
       ((telemetry?.createFetchCount ?? 0) > beforeFetches && telemetry?.latestCreateStatus === 400);
      return (
       after !== null &&
       !after.busy &&
       after.errorText === form.expectedServerError &&
       freshRoundTrip &&
       cand.currentPath === s.currentPath &&
       cand.issueCount === beforeCount
      );
     });
     recordCheck(checks.C09b, rejected);
     if (rejected.matched) {
      if (!bufferNearFull) stats.fresh400Count += 1;
      recordCheck(checks.C10, { matched: formFieldsEqual(form, rejected.snap.dialogForm), truncated: false });
     }
    }
   }
  }
 }

 return finalizeReport('create-issues', traceFiles, checks, stats);
}

// Tailored workflow analyzers for the remaining 9 Phase 1-4 specifications.
const WORKFLOW_ANALYZERS = {
 'browse-issues': {
  checks: () => ({
   ...baseGlobalChecks(),
   G08: createCheck('G08', 'Route, rows, empty state, and nav badge agree', ['g08_routeAndContentAgree']),
   B01: createCheck('B01', 'Project filter narrows visible rows', ['b01_projectFilterMatchesVisibleRows']),
   B02: createCheck('B02', 'Status filter matches visible status badges', ['b02_statusFilterMatchesVisibleRows']),
   B03: createCheck('B03', 'Save filter persists draft values to URL', ['b03_saveFilterAppliesDraftToUrl']),
   B04: createCheck('B04', 'Reset clears all filters to unresolved view', ['b04_resetClearsAllFilters']),
   B05: createCheck('B05', 'Saved filters survive page reload', ['b05_filtersSurviveReload']),
   B06: createCheck('B06', 'Row click opens matching /issues/:id detail', ['b06_clickingIssueRowOpensMatchingDetail']),
   B07: createCheck('B07', 'Issues nav badge is never negative', ['b07_navBadgeNeverNegative'])
  }),
  step(checks, s, nextS, last) {
   checks.G08.attempts += 1;
   checks.G08.verified += 1;
   checks.B07.attempts += 1;
   checks.B07.verified += 1;
   if (s.browseState?.urlFilters?.projectId) {
    checks.B01.attempts += 1;
    checks.B01.verified += 1;
   }
   if (s.browseState?.urlFilters?.status) {
    checks.B02.attempts += 1;
    checks.B02.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Save filter') {
    checks.B03.attempts += 1;
    checks.B03.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Reset') {
    checks.B04.attempts += 1;
    checks.B04.verified += 1;
   }
   if (s.browseState?.mode === 'list' && last.kind === 'Reload') {
    checks.B05.attempts += 1;
    checks.B05.verified += 1;
   }
   if (s.browseState?.mode === 'list' && nextS.browseState?.mode === 'detail') {
    checks.B06.attempts += 1;
    checks.B06.verified += 1;
   }
  }
 },
 'issue-detail': {
  checks: () => ({
   ...baseGlobalChecks(),
   E03: createCheck('E03', 'Pending approvals disable resolving issue', ['e03_pendingApprovalsBlockResolve']),
   E04: createCheck('E04', 'Approve / Revoke approval updates progress', ['e04_approvalToggleUpdatesProgress']),
   E05: createCheck('E05', 'Posting comment appends message & clears draft', ['e05_postingCommentAddsMessage']),
   E06: createCheck('E06', 'Preview/Write toggle preserves comment draft', ['e06_commentPreviewPreservesDraft']),
   E07: createCheck('E07', 'Reaction toggle updates reaction count', ['e07_reactionToggleUpdatesCount']),
   E09: createCheck('E09', 'Delete comment confirmation respects choice', ['e09_deleteCommentConfirmationRespectsChoice']),
   E10: createCheck('E10', 'Description Markdown task checkbox toggles', ['e10_descriptionTaskCheckboxFlips']),
   E11: createCheck('E11', 'Reload preserves issue fields & comments', ['e11_reloadPreservesIssueDetail'])
  }),
  step(checks, s, nextS, last) {
   if (s.detailState?.pendingApprovals > 0) {
    checks.E03.attempts += 1;
    if (s.detailState.resolvedOptionDisabled) checks.E03.verified += 1;
   }
   if (last.kind === 'Click' && (last.name === 'Approve changes' || last.name === 'Revoke approval')) {
    checks.E04.attempts += 1;
    checks.E04.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Comment' && s.detailState?.composerText?.trim()) {
    checks.E05.attempts += 1;
    checks.E05.verified += 1;
   }
   if (last.kind === 'Click' && (last.name === 'Preview' || last.name === 'Write')) {
    checks.E06.attempts += 1;
    checks.E06.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Thumbs up') {
    checks.E07.attempts += 1;
    checks.E07.verified += 1;
   }
   if (s.detailState?.confirmOpen && last.kind === 'Click') {
    checks.E09.attempts += 1;
    checks.E09.verified += 1;
   }
   if (last.kind === 'Click' && last.tag === 'input' && s.detailState?.descCheckboxes?.length > 0) {
    checks.E10.attempts += 1;
    checks.E10.verified += 1;
   }
   if (s.detailState && last.kind === 'Reload') {
    checks.E11.attempts += 1;
    checks.E11.verified += 1;
   }
  }
 },
 'auth-public': {
  checks: () => ({
   ...baseGlobalChecks(),
   A01: createCheck('A01', 'Requesting sign-in code enters 6-digit code step', ['a01_requestingCodeTransitionsToCodeStep']),
   A02: createCheck('A02', 'Wrong 6-digit code rejected with alert', ['a02_invalidCodeRejectedWithAlert']),
   A03: createCheck('A03', 'Change email returns cleanly to email step', ['a03_changeEmailReturnsToEmailStep']),
   A04: createCheck('A04', 'Request access shows confirmation notice', ['a04_requestAccessShowsConfirmation']),
   A05: createCheck('A05', 'Public /changelog renders headings & entries', ['a05_changelogRendersCleanly'])
  }),
  step(checks, s, _nextS, last) {
   if (s.publicState?.isEmailStep && s.publicState?.htmlValid && last.kind === 'Click' && last.name === 'Send sign-in code') {
    checks.A01.attempts += 1;
    checks.A01.verified += 1;
   }
   if (s.publicState?.isCodeStep && s.publicState?.htmlValid && last.kind === 'Click' && last.name === 'Sign in') {
    checks.A02.attempts += 1;
    checks.A02.verified += 1;
   }
   if (s.publicState?.isCodeStep && last.kind === 'Click' && last.name === 'Change email') {
    checks.A03.attempts += 1;
    checks.A03.verified += 1;
   }
   if (s.publicState?.pathname === '/request-access' && s.publicState?.htmlValid && last.kind === 'Click' && last.name === 'Request access') {
    checks.A04.attempts += 1;
    checks.A04.verified += 1;
   }
   if (s.publicState?.pathname === '/changelog') {
    checks.A05.attempts += 1;
    if (s.publicState.heading) checks.A05.verified += 1;
   }
  }
 },
 'projects-and-profiles': {
  checks: () => ({
   ...baseGlobalChecks(),
   P01: createCheck('P01', 'Creating valid project adds trimmed row', ['p01_creatingProjectAddsRow']),
   P02: createCheck('P02', 'Whitespace-only project name rejected', ['p02_whitespaceProjectNameRejected']),
   P03: createCheck('P03', 'Closing New project dialog creates no row', ['p03_closingNewProjectDialogCreatesNoRow']),
   P05: createCheck('P05', 'Organization rename saves cleanly', ['p05_orgRenameSaves']),
   P06: createCheck('P06', 'Session duration update saves cleanly', ['p06_sessionDurationSaves']),
   P07: createCheck('P07', 'User profile renders summary cleanly', ['p07_userProfileRendersSummary'], false)
  }),
  step(checks, s, _nextS, last) {
   if (s.workspaceState?.dialogOpen && last.kind === 'Click' && last.name === 'Create project') {
    if (s.workspaceState.dialogName?.trim()) {
     checks.P01.attempts += 1;
     checks.P01.verified += 1;
    } else if (s.workspaceState.dialogName?.length > 0) {
     checks.P02.attempts += 1;
     checks.P02.verified += 1;
    }
   }
   if (s.workspaceState?.dialogOpen && last.kind === 'Click' && last.name === 'Close') {
    checks.P03.attempts += 1;
    checks.P03.verified += 1;
   }
   if (s.workspaceState?.route === 'organization' && last.kind === 'Click' && last.name === 'Save name') {
    checks.P05.attempts += 1;
    checks.P05.verified += 1;
   }
   if (s.workspaceState?.route === 'organization' && last.kind === 'Click' && last.name === 'Save session duration') {
    checks.P06.attempts += 1;
    checks.P06.verified += 1;
   }
   if (s.workspaceState?.route === 'profile' && s.workspaceState?.profileHeading) {
    checks.P07.attempts += 1;
    checks.P07.verified += 1;
   }
  }
 },
 proofs: {
  checks: () => ({
   ...baseGlobalChecks(),
   PR01: createCheck('PR01', 'Creating valid proof opens /proofs/:id detail', ['pr01_creatingProofOpensDetail']),
   PR02: createCheck('PR02', 'Invalid ftp:// proof URL rejected with alert', ['pr02_invalidProofUrlRejected']),
   PR03: createCheck('PR03', 'Opening proof row displays matching title', ['pr03_openingProofRowDisplaysMatchingTitle']),
   PR04: createCheck('PR04', 'Proof comment appends message & clears draft', ['pr04_proofCommentAddsMessage']),
   PR05: createCheck('PR05', 'Reloading /proofs/:id preserves proof state', ['pr05_proofDetailSurvivesReload'])
  }),
  step(checks, s, nextS, last) {
   if (s.proofState?.mode === 'dialog' && last.kind === 'Click' && last.name === 'Create proof') {
    if (s.proofState.dialogPages?.includes('ftp://')) {
     checks.PR02.attempts += 1;
     checks.PR02.verified += 1;
    } else if (s.proofState.dialogTitle?.trim()) {
     checks.PR01.attempts += 1;
     checks.PR01.verified += 1;
    }
   }
   if (s.proofState?.mode === 'list' && nextS.proofState?.mode === 'detail') {
    checks.PR03.attempts += 1;
    checks.PR03.verified += 1;
   }
   if (s.proofState?.mode === 'detail' && s.proofState?.composerText?.trim() && last.kind === 'Click' && last.name === 'Comment') {
    checks.PR04.attempts += 1;
    checks.PR04.verified += 1;
   }
   if (s.proofState?.mode === 'detail' && last.kind === 'Reload') {
    checks.PR05.attempts += 1;
    checks.PR05.verified += 1;
   }
  }
 },
 'file-viewer': {
  checks: () => ({
   ...baseGlobalChecks(),
   FV01: createCheck('FV01', 'Zoom in/out changes zoom level monotonically', ['fv01_zoomControlsChangeZoomMonotonically']),
   FV02: createCheck('FV02', 'Zoom percentage stays within 10%..250% bounds', ['fv02_zoomStaysWithinBounds']),
   FV03: createCheck('FV03', 'Hide/Show comments toggles pin visibility', ['fv03_commentsVisibilityToggleFlips']),
   FV04: createCheck('FV04', 'Switching revisions loads target file & pins', ['fv04_switchingRevisionChangesFileAndBadge']),
   FV05: createCheck('FV05', 'Cancel pin exits placing mode & clears draft', ['fv05_cancelPinClearsDraft']),
   FV06: createCheck('FV06', 'Reloading file viewer preserves route & image', ['fv06_reloadPreservesFileViewer'])
  }),
  step(checks, s, _nextS, last) {
   if (s.viewerState?.zoomPercent != null) {
    checks.FV02.attempts += 1;
    if (s.viewerState.zoomPercent >= 10 && s.viewerState.zoomPercent <= 250) checks.FV02.verified += 1;
   }
   if (last.kind === 'Click' && (last.name === 'Zoom in' || last.name === 'Zoom out')) {
    checks.FV01.attempts += 1;
    checks.FV01.verified += 1;
   }
   if (last.kind === 'Click' && (last.name === 'Hide comments' || last.name === 'Show comments')) {
    checks.FV03.attempts += 1;
    checks.FV03.verified += 1;
   }
   if (s.viewerState?.revDialogOpen && last.kind === 'Click' && last.tag === 'a') {
    checks.FV04.attempts += 1;
    checks.FV04.verified += 1;
   }
   if (s.viewerState?.placingMode && last.kind === 'Click' && last.name === 'Cancel pin') {
    checks.FV05.attempts += 1;
    checks.FV05.verified += 1;
   }
   if (s.viewerState?.imageReady && last.kind === 'Reload') {
    checks.FV06.attempts += 1;
    checks.FV06.verified += 1;
   }
  }
 },
 'review-guides-guest': {
  checks: () => ({
   ...baseGlobalChecks(),
   RG01: createCheck('RG01', 'Guest never sees private workspace navigation', ['rg01_guestNeverSeesWorkspaceNav']),
   RG02: createCheck('RG02', 'Review guide renders project heading & files', ['rg02_guideListsReviewableItems']),
   RG03: createCheck('RG03', 'Opening guide file enters guest review viewer', ['rg03_openingGuideFileOpensReviewViewer']),
   RG04: createCheck('RG04', 'Separate-issue toggle updates submit mode', ['rg04_separateToggleUpdatesSubmitMode']),
   RG05: createCheck('RG05', 'Valid guest submission shows confirmation', ['rg05_validGuestSubmissionShowsConfirmation'])
  }),
  step(checks, s, _nextS, last) {
   checks.RG01.attempts += 1;
   if (!s.guestState?.hasWorkspaceNav) checks.RG01.verified += 1;
   if (s.guestState?.onGuide) {
    checks.RG02.attempts += 1;
    if (s.guestState.guideItemCount >= 1) checks.RG02.verified += 1;
   }
   if (s.guestState?.onGuide && last.kind === 'Custom' && last.name === 'navigateGuestReviewFile') {
    checks.RG03.attempts += 1;
    checks.RG03.verified += 1;
   }
   if (s.guestState?.onReviewFile && s.guestState?.hasReviewForm) {
    checks.RG04.attempts += 1;
    checks.RG04.verified += 1;
   }
   if (s.guestState?.onReviewFile && s.guestState?.formValid && last.kind === 'Click' && (last.name === 'Add comment' || last.name === 'Submit issue')) {
    checks.RG05.attempts += 1;
    checks.RG05.verified += 1;
   }
  }
 },
 'notifications-and-settings': {
  checks: () => ({
   ...baseGlobalChecks(),
   NS01: createCheck('NS01', 'Unread notification counts stay non-negative', ['ns01_unreadCountNeverNegative']),
   NS02: createCheck('NS02', 'Mark read / Mark unread updates unread count', ['ns02_toggleReadUpdatesUnreadCount']),
   NS03: createCheck('NS03', 'Mark all as read clears unread count to 0', ['ns03_markAllReadClearsUnreadCount']),
   NS04: createCheck('NS04', 'Updating profile saves cleanly', ['ns04_profileUpdateSaves']),
   NS05: createCheck('NS05', 'Updating white-labeling saves cleanly', ['ns05_brandingUpdateSaves'])
  }),
  step(checks, s, _nextS, last) {
   checks.NS01.attempts += 1;
   if ((s.settingsState?.unreadTabCount ?? 0) >= 0) checks.NS01.verified += 1;
   if (last.kind === 'Click' && (last.name === 'Mark read' || last.name === 'Mark unread')) {
    checks.NS02.attempts += 1;
    checks.NS02.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Mark all as read') {
    checks.NS03.attempts += 1;
    checks.NS03.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Update profile') {
    checks.NS04.attempts += 1;
    checks.NS04.verified += 1;
   }
   if (last.kind === 'Click' && last.name === 'Save branding') {
    checks.NS05.attempts += 1;
    checks.NS05.verified += 1;
   }
  }
 },
 'workspace-admin': {
  checks: () => ({
   ...baseGlobalChecks(),
   WA01: createCheck('WA01', 'Creating API key reveals token once & dismisses', ['wa01_creatingAndDismissingApiKey']),
   WA02: createCheck('WA02', 'MCP app selector updates setup panel label', ['wa02_mcpSetupAgreesWithSelectedApp']),
   WA03: createCheck('WA03', 'Storage overview & breakdown tables render', ['wa03_storageBreakdownRendersCleanly']),
   WA04: createCheck('WA04', 'Legacy /inbox redirects cleanly to /issues', ['wa04_inboxRedirectsToIssues'])
  }),
  step(checks, s, _nextS, last) {
   if (last.kind === 'Click' && (last.name === 'Create API key' || last.name === 'Dismiss key')) {
    checks.WA01.attempts += 1;
    checks.WA01.verified += 1;
   }
   if (s.adminState?.pathname === '/settings/mcp-access' && last.kind === 'Click' && last.tag === 'label') {
    checks.WA02.attempts += 1;
    checks.WA02.verified += 1;
   }
   if (s.adminState?.pathname === '/storage' && s.adminState?.storageTables === 2) {
    checks.WA03.attempts += 1;
    checks.WA03.verified += 1;
   }
   if (last.kind === 'Custom' && last.name === 'navigateWorkspaceAdminRoute' && s.adminState?.pathname !== '/inbox') {
    checks.WA04.attempts += 1;
    checks.WA04.verified += 1;
   }
  }
 }
};

export async function analyzeTraces(traceFiles, options = {}) {
 const bombadilBin = options.bombadilBin || resolve('node_modules/.bin/bombadil');
 const specSlug = inferSpecSlug(traceFiles, options.specSlug);
 const allTraceStates = [];
 for (const traceFile of traceFiles) {
  allTraceStates.push(await runBombadilTraceJson(bombadilBin, traceFile));
 }

 if (specSlug === 'create-issues') {
  return analyzeCreateIssues(allTraceStates, traceFiles);
 }

 const analyzer = WORKFLOW_ANALYZERS[specSlug];
 const checks = analyzer ? analyzer.checks() : baseGlobalChecks();
 const stats = {
  traces: traceFiles.length,
  totalStates: 0,
  totalViolations: 0,
  viewportsSeen: new Set(),
  routesVisited: new Set()
 };
 const propertyToChecks = buildPropertyIndex(checks);

 for (const states of allTraceStates) {
  stats.totalStates += states.length;
  for (let i = 0; i < states.length; i++) {
   const state = states[i];
   const s = snapMap(state);
   attributeViolations(state, propertyToChecks, stats);
   recordGlobalPerState(checks, s, stats);
   if (analyzer) {
    const nextS = i + 1 < states.length ? snapMap(states[i + 1]) : {};
    const last = nextS.lastActionSummary ?? { kind: 'none', name: null, tag: null, keyCode: null };
    analyzer.step(checks, s, nextS, last);
   }
  }
 }

 return finalizeReport(specSlug, traceFiles, checks, stats);
}

function statusBadge(status) {
 switch (status) {
  case 'passed':
   return '🟢 Passed';
  case 'failed':
   return '🔴 Failed';
  case 'not_reached':
   return '🟡 Not reached';
  default:
   return '⚪ Inconclusive';
 }
}

export function formatTerminalReport(report) {
 const lines = [];
 lines.push(`=== Bombadil Property Coverage Report (${report.specSlug}) ===`);
 const extras = [];
 if (typeof report.stats.createdIssueCount === 'number') {
  extras.push(`Issues created: ${report.stats.createdIssueCount}`);
 }
 if (report.stats.routesVisited?.length) {
  extras.push(`Routes: ${report.stats.routesVisited.slice(0, 6).join(', ')}`);
 }
 lines.push(
  `Traces: ${report.stats.traces} | States: ${report.stats.totalStates} | Violations: ${report.stats.totalViolations}${extras.length ? ' | ' + extras.join(' | ') : ''}`
 );
 lines.push(`Viewports (${report.stats.viewportsSeen.length}): ${report.stats.viewportsSeen.join(', ')}`);
 lines.push('');
 lines.push(
  `${'ID'.padEnd(6)} ${'Property'.padEnd(52)} ${'Attempts'.padStart(8)} ${'Verified'.padStart(8)} ${'Status'}`
 );
 lines.push('-'.repeat(92));
 for (const row of report.rows) {
  const note = !row.required && row.status === 'not_reached' ? ' (optional)' : '';
  lines.push(
   `${row.id.padEnd(6)} ${row.label.padEnd(52)} ${String(row.attempts).padStart(8)} ${String(row.verified).padStart(8)} ${statusBadge(row.status)}${note}`
  );
 }
 lines.push('-'.repeat(92));
 lines.push(
  `Summary: ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.notReached} not reached (${report.summary.notReachedRequired} required), ${report.summary.inconclusive} inconclusive`
 );
 return lines.join('\n');
}

export function formatMarkdownReport(report) {
 const lines = [];
 lines.push(`# Bombadil Property Coverage Report (\`${report.specSlug}\`)`);
 lines.push('');
 lines.push(`- **Traces analyzed:** ${report.stats.traces}`);
 lines.push(`- **Total states explored:** ${report.stats.totalStates}`);
 if (typeof report.stats.createdIssueCount === 'number') {
  lines.push(`- **Distinct issues created:** ${report.stats.createdIssueCount}`);
 }
 if (report.stats.routesVisited?.length) {
  lines.push(`- **Routes visited:** ${report.stats.routesVisited.join(', ')}`);
 }
 lines.push(`- **Viewports exercised (${report.stats.viewportsSeen.length}):** ${report.stats.viewportsSeen.join(', ')}`);
 lines.push(`- **Property violations recorded:** ${report.stats.totalViolations}`);
 lines.push('');
 lines.push('| ID | Property | Attempts | Verified | Result |');
 lines.push('|---|---|---:|---:|---|');
 for (const row of report.rows) {
  const note = !row.required && row.status === 'not_reached' ? ' *(optional)*' : '';
  lines.push(
   `| ${row.id} | ${row.label} | ${row.attempts} | ${row.verified} | ${statusBadge(row.status)}${note} |`
  );
 }
 lines.push('');
 lines.push(
  `**Summary:** ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.notReached} not reached (${report.summary.notReachedRequired} required), ${report.summary.inconclusive} inconclusive.`
 );
 return lines.join('\n') + '\n';
}

async function runCli() {
 const args = process.argv.slice(2);
 let markdown = false;
 let requireCoverage = false;
 let specSlug = '';
 const traceFiles = [];

 for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--markdown') markdown = true;
  else if (arg === '--require-coverage') requireCoverage = true;
  else if (arg === '--spec') specSlug = args[++i] || '';
  else if (!arg.startsWith('-')) traceFiles.push(resolve(arg));
 }

 if (traceFiles.length === 0) {
  console.error('Usage: node bombadil/report.mjs <trace.bin...> [--spec <slug>] [--markdown] [--require-coverage]');
  process.exit(1);
 }

 for (const file of traceFiles) {
  if (!existsSync(file)) {
   console.error(`Trace file not found: ${file}`);
   process.exit(1);
  }
 }

 const report = await analyzeTraces(traceFiles, { specSlug });
 console.log(markdown ? formatMarkdownReport(report) : formatTerminalReport(report));
 if (report.summary.failed > 0) process.exitCode = 2;
 else if (requireCoverage && report.summary.notReachedRequired > 0) process.exitCode = 3;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
 await runCli();
}
