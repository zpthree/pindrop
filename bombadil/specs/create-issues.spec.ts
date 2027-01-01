/**
 * Bombadil property-based specification: Creating issues (/issues -> "New issue" dialog -> /issues/:id)
 *
 * Reference implementation for Pindrop's Bombadil workflow specifications.
 *
 * Scope & safety note:
 * Actions are focused on the issue-creation workflow: opening/closing the
 * "New issue" dialog (Close button, Escape key, backdrop click), switching
 * projects, populating and clearing fields (including plain text & Markdown
 * descriptions, valid/invalid/proof-matching/file URLs, due dates, and the
 * "separate issue" opt-out), submitting valid and invalid forms, recovering
 * from validation rejections, reloading created issues, navigating back to
 * /issues, scrolling, and resizing across target responsive viewports.
 * Destructive or unrelated flows (logout, settings, deletion) are excluded.
 */

import { always, eventually, next } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  getFingerprint,
  registerCustomAction,
  weighted,
  type ActionTemplate,
  type Fingerprint,
  type Point,
} from "@antithesishq/bombadil/browser";
import { scroll, viewports } from "@antithesishq/bombadil/browser/defaults/actions";
import {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";
import fixtures from "../fixtures.json";

// Re-export Bombadil's built-in global error checks by name (never `export *`,
// which would also pull in unrestricted `defaultActions`).
//   G01 -> noUncaughtExceptions
//   G02 -> noUnhandledPromiseRejections
//   G03 -> noHttpErrorCodes (+ g03_noUnexpectedApiHttpErrors below)
//   G04 -> noConsoleErrors
export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
};

// ---------------------------------------------------------------------------
// Seeded fixture constants (shared with bombadil/run.mjs via fixtures.json)
// ---------------------------------------------------------------------------

const ACTIVE_PROOF_PROJECT = fixtures.activeProof.projectName;
const ACTIVE_PROOF_TITLE = fixtures.activeProof.title;
const ACTIVE_PROOF_URL = fixtures.activeProof.pageUrl;

const TARGET_VIEWPORTS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 900 },
  { width: 1440, height: 900 },
];

// ---------------------------------------------------------------------------
// Pure helper types and functions (unexported — Bombadil only treats top-level
// exports as properties or action generators)
// ---------------------------------------------------------------------------

type ClickTarget = {
  fingerprint: Fingerprint;
  point: Point;
};

type DescriptionKind =
  | "blank"
  | "plain"
  | "markdown_task"
  | "markdown_link"
  | "markdown_formatting";

type DescriptionExpectation = {
  kind: DescriptionKind;
  trimmed: string;
  normalizedPlainText: string;
  expectedUncheckedTasks: number;
  expectedCheckedTasks: number;
  expectedLinkHrefs: string[];
  expectedStrongTexts: string[];
  expectedCodeTexts: string[];
  expectedSubstrings: string[];
};

type DialogFormState = {
  busy: boolean;
  submitDisabled: boolean;
  closeDisabled: boolean;
  projectMenuOpen: boolean;
  htmlValid: boolean;
  serverValid: boolean;
  expectedServerError: string | null;
  projectId: string;
  projectName: string;
  title: string;
  expectedTitle: string;
  pageUrl: string;
  expectedCanonicalUrl: string | null;
  isFileUrl: boolean;
  matchesActiveProofUrl: boolean;
  expectedLinkedProofTitle: string | null;
  environment: string;
  expectedEnvironment: string;
  description: string;
  descriptionExpectation: DescriptionExpectation;
  dueDate: string;
  separateIssue: boolean;
  errorText: string;
};

type DialogControls = {
  closeButton: ClickTarget | null;
  backdropTarget: ClickTarget | null;
  submitButton: ClickTarget | null;
  projectCombobox: ClickTarget | null;
  projectOptions: ClickTarget[];
  titleInput: ClickTarget | null;
  urlInput: ClickTarget | null;
  environmentInput: ClickTarget | null;
  descriptionInput: ClickTarget | null;
  separateCheckbox: ClickTarget | null;
  focusedField: "title" | "url" | "environment" | "description" | "other";
};

type DetailState = {
  id: string;
  heading: string;
  projectName: string;
  environment: string;
  status: string;
  dueDate: string;
  pageUrl: string | null;
  hasLegacyFileActions: boolean;
  parentProofTitle: string | null;
  descText: string;
  isNoDescriptionPlaceholder: boolean;
  uncheckedTaskCount: number;
  checkedTaskCount: number;
  linkHrefs: string[];
  strongTexts: string[];
  codeTexts: string[];
};

function centerPoint(el: Element): Point | null {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
  };
}

function toClickTarget(el: Element | null, doc: Document, win: Window): ClickTarget | null {
  if (!el) return null;
  if (el instanceof HTMLButtonElement && el.disabled) return null;
  if (el instanceof HTMLInputElement && el.disabled) return null;
  if (el instanceof HTMLTextAreaElement && el.disabled) return null;
  const point = centerPoint(el);
  if (!point) return null;
  if (point.x < 1 || point.y < 1 || point.x >= win.innerWidth || point.y >= win.innerHeight) {
    return null;
  }
  const hit = doc.elementFromPoint(point.x, point.y);
  if (!hit || (hit !== el && !el.contains(hit))) {
    return null;
  }
  return { fingerprint: getFingerprint(el), point };
}

function isHorizontallyWithinViewport(el: Element | null, win: Window): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= win.innerWidth + 1;
}

function findNewIssueDialog(doc: Document): HTMLDialogElement | null {
  const dialog = doc.querySelector<HTMLDialogElement>('dialog[aria-label="New issue"]');
  return dialog && dialog.open ? dialog : null;
}

function canonicalServerPageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) return null;
    if (parsed.username || parsed.password || parsed.hostname.includes("*")) return null;
    parsed.hash = "";
    return parsed.href;
  } catch {
    return null;
  }
}

function normalizeProofPageUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return raw;
    url.hash = "";
    if (url.pathname.length > 1 && url.pathname.endsWith("/") && !url.pathname.endsWith("//")) {
      url.pathname = url.pathname.slice(0, -1);
    }
    return url.href;
  } catch {
    return raw;
  }
}

function isValidDueDate(raw: string): boolean {
  if (!raw) return true;
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

/**
 * Mirrors server validation order in src/lib/server/store.ts:createReport so
 * C09b can verify both rejection and the exact expected validation error text.
 */
function expectedServerValidationError(fields: {
  projectId: string;
  title: string;
  pageUrl: string;
  environment: string;
  description: string;
  dueDate: string;
}): string | null {
  if (!fields.projectId.trim() || fields.projectId.length > 24) {
    return "Invalid project ID";
  }
  const pageTrimmed = fields.pageUrl.trim();
  if (!pageTrimmed || fields.pageUrl.length > 2048) {
    return "Invalid page URL";
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(pageTrimmed);
  } catch {
    return "Invalid page URL";
  }
  if (
    !["http:", "https:", "file:"].includes(parsedUrl.protocol) ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.hostname.includes("*")
  ) {
    return "Only HTTP(S) or file URLs allowed";
  }
  if (!fields.environment.trim() || fields.environment.length > 80) {
    return "Invalid environment";
  }
  if (!fields.title.trim() || fields.title.length > 200) {
    return "Invalid title";
  }
  if (fields.description.length > 10000) {
    return "Invalid description";
  }
  if (!isValidDueDate(fields.dueDate)) {
    return "Enter a valid due date in YYYY-MM-DD format or null to clear it.";
  }
  return null;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function analyzeDescriptionInput(raw: string): DescriptionExpectation {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      kind: "blank",
      trimmed: "",
      normalizedPlainText: "",
      expectedUncheckedTasks: 0,
      expectedCheckedTasks: 0,
      expectedLinkHrefs: [],
      expectedStrongTexts: [],
      expectedCodeTexts: [],
      expectedSubstrings: [],
    };
  }

  const lines = trimmed.split(/\r?\n/);
  let expectedUncheckedTasks = 0;
  let expectedCheckedTasks = 0;
  const expectedSubstrings: string[] = [];

  for (const line of lines) {
    const unchecked = /^\s*[-+*]\s+\[ \]\s+(.+)$/.exec(line);
    if (unchecked) {
      expectedUncheckedTasks += 1;
      expectedSubstrings.push(normalizeText(unchecked[1]));
      continue;
    }
    const checked = /^\s*[-+*]\s+\[[xX]\]\s+(.+)$/.exec(line);
    if (checked) {
      expectedCheckedTasks += 1;
      expectedSubstrings.push(normalizeText(checked[1]));
    }
  }

  const expectedLinkHrefs: string[] = [];
  for (const match of trimmed.matchAll(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g)) {
    expectedSubstrings.push(normalizeText(match[1]));
    expectedLinkHrefs.push(match[2]);
  }

  const expectedStrongTexts: string[] = [];
  for (const match of trimmed.matchAll(/\*\*([^*]+)\*\*/g)) {
    const content = normalizeText(match[1]);
    if (content) {
      expectedStrongTexts.push(content);
      expectedSubstrings.push(content);
    }
  }

  const expectedCodeTexts: string[] = [];
  for (const match of trimmed.matchAll(/`([^`]+)`/g)) {
    const content = normalizeText(match[1]);
    if (content) {
      expectedCodeTexts.push(content);
      expectedSubstrings.push(content);
    }
  }

  let kind: DescriptionKind = "plain";
  if (expectedUncheckedTasks > 0 || expectedCheckedTasks > 0) {
    kind = "markdown_task";
  } else if (expectedLinkHrefs.length > 0) {
    kind = "markdown_link";
  } else if (expectedStrongTexts.length > 0 || expectedCodeTexts.length > 0) {
    kind = "markdown_formatting";
  }

  return {
    kind,
    trimmed,
    normalizedPlainText: normalizeText(trimmed),
    expectedUncheckedTasks,
    expectedCheckedTasks,
    expectedLinkHrefs,
    expectedStrongTexts,
    expectedCodeTexts,
    expectedSubstrings,
  };
}

function descriptionMatchesDetail(exp: DescriptionExpectation, detail: DetailState): boolean {
  if (exp.kind === "blank") {
    return detail.isNoDescriptionPlaceholder;
  }
  if (detail.isNoDescriptionPlaceholder || detail.descText.length === 0) {
    return false;
  }
  if (exp.kind === "plain") {
    return detail.descText === exp.normalizedPlainText;
  }
  if (
    detail.uncheckedTaskCount !== exp.expectedUncheckedTasks ||
    detail.checkedTaskCount !== exp.expectedCheckedTasks
  ) {
    return false;
  }
  for (const href of exp.expectedLinkHrefs) {
    if (!detail.linkHrefs.includes(href)) return false;
  }
  for (const strong of exp.expectedStrongTexts) {
    if (!detail.strongTexts.includes(strong)) return false;
  }
  for (const code of exp.expectedCodeTexts) {
    if (!detail.codeTexts.includes(code)) return false;
  }
  for (const text of exp.expectedSubstrings) {
    if (!detail.descText.includes(text)) return false;
  }
  return true;
}

function formFieldsEqual(a: DialogFormState, b: DialogFormState): boolean {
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

function parseIssueId(pathname: string): string | null {
  const match = /^\/issues\/([a-f0-9]{24})$/.exec(pathname);
  return match ? match[1] : null;
}

function isCreateSubmitAction(summary: { kind: string; name: string | null }): boolean {
  return summary.kind === "Click" && summary.name === "Create issue";
}

function isDismissAction(summary: {
  kind: string;
  name: string | null;
  tag: string | null;
  keyCode: number | null;
}): boolean {
  if (summary.kind === "Click" && summary.name === "Close") return true;
  if (summary.kind === "Click" && summary.tag === "dialog" && summary.name === "New issue") {
    return true;
  }
  if (summary.kind === "PressKey" && summary.keyCode === 27) return true;
  return false;
}

// ---------------------------------------------------------------------------
// State extractors (strictly observational, JSON-serializable)
// ---------------------------------------------------------------------------

const currentPath = extract((state) => state.window.location.pathname);

const currentIssueId = extract((state) => parseIssueId(state.window.location.pathname));

const viewportSize = extract((state) => ({
  width: state.window.innerWidth,
  height: state.window.innerHeight,
}));

const hasHorizontalOverflow = extract(
  (state) => state.document.documentElement.scrollWidth > state.window.innerWidth,
);

const issueCount = extract((state) => {
  const raw = state.document
    .querySelector('.primary-nav a[href="/issues"] .nav-count')
    ?.textContent?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Number(raw);
});

const listState = extract((state) => {
  const path = state.window.location.pathname;
  if (path !== "/issues") return null;
  const rows = Array.from(state.document.querySelectorAll("tr.report-row"));
  return {
    rowCount: rows.length,
    hasEmptyState: Boolean(state.document.querySelector(".panel.empty")),
    hasDetailArticle: Boolean(state.document.querySelector("#feedback-detail")),
    hasActiveFilterQuery: state.window.location.search.length > 0,
  };
});

const detailState = extract((state): DetailState | null => {
  const id = parseIssueId(state.window.location.pathname);
  if (!id) return null;
  const article = state.document.querySelector("#feedback-detail");
  if (!article) return null;

  const heading = article.querySelector("header.detail-header h1")?.textContent?.trim() ?? "";
  const projectName =
    article.querySelector(".detail-sidebar .sidebar-project strong")?.textContent?.trim() ?? "";
  const environment =
    article.querySelector(".detail-sidebar .sidebar-project .badge.environment")?.textContent?.trim() ??
    "";
  const statusSelect = article.querySelector<HTMLSelectElement>(".detail-sidebar select");
  const dueDateInput = article.querySelector<HTMLInputElement>(
    '.detail-sidebar input[type="date"]',
  );
  const locationLink = article.querySelector<HTMLAnchorElement>(".location-block a");
  const locationText =
    locationLink?.textContent?.trim() ??
    article.querySelector(".location-block")?.textContent?.trim() ??
    null;
  const hasLegacyFileActions = Boolean(article.querySelector("header.detail-header .file-actions"));
  const parentProofTitle =
    article.querySelector(".detail-sidebar .parent-proof-card .parent-proof-title")?.textContent?.trim() ??
    null;

  const descEl = article.querySelector(".description");
  const descText = normalizeText(descEl?.textContent ?? "");
  const uncheckedTaskCount = descEl
    ? descEl.querySelectorAll('input[type="checkbox"][data-task-index]:not(:checked)').length
    : 0;
  const checkedTaskCount = descEl
    ? descEl.querySelectorAll('input[type="checkbox"][data-task-index]:checked').length
    : 0;
  const linkHrefs = descEl
    ? Array.from(descEl.querySelectorAll("a[href]")).map((a) => a.getAttribute("href") ?? "")
    : [];
  const strongTexts = descEl
    ? Array.from(descEl.querySelectorAll("strong")).map((el) => normalizeText(el.textContent ?? ""))
    : [];
  const codeTexts = descEl
    ? Array.from(descEl.querySelectorAll("code")).map((el) => normalizeText(el.textContent ?? ""))
    : [];

  return {
    id,
    heading,
    projectName,
    environment,
    status: statusSelect?.value ?? "",
    dueDate: dueDateInput?.value ?? "",
    pageUrl: locationText,
    hasLegacyFileActions,
    parentProofTitle,
    descText,
    isNoDescriptionPlaceholder: descText === "No description provided.",
    uncheckedTaskCount,
    checkedTaskCount,
    linkHrefs,
    strongTexts,
    codeTexts,
  };
});

const dialogForm = extract((state): DialogFormState | null => {
  const dialog = findNewIssueDialog(state.document);
  if (!dialog) return null;
  const form = dialog.querySelector("form");
  if (!form) return null;

  const select = form.querySelector<HTMLSelectElement>("select");
  const titleInput = form.querySelector<HTMLInputElement>(
    'input[placeholder="What needs attention?"]',
  );
  const urlInput = form.querySelector<HTMLInputElement>('input[type="url"]');
  const envInput = form.querySelector<HTMLInputElement>('input[maxlength="80"]');
  const descInput = form.querySelector<HTMLTextAreaElement>("textarea");
  const dueInput = form.querySelector<HTMLInputElement>('input[type="date"]');
  const separateInput = form.querySelector<HTMLInputElement>('input[type="checkbox"]');
  const submitBtn = form.querySelector<HTMLButtonElement>("button:not([type='button'])");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("button.close");
  const errorEl = form.querySelector<HTMLElement>('p.error[role="alert"]');
  const projectMenuOpen = Boolean(dialog.querySelector(".fn-select-menu:not([hidden])"));

  const projectId = select?.value ?? "";
  const projectName = select?.selectedOptions[0]?.textContent?.trim() ?? "";
  const title = titleInput?.value ?? "";
  const pageUrl = urlInput?.value ?? "";
  const environment = envInput?.value ?? "";
  const description = descInput?.value ?? "";
  const dueDate = dueInput?.value ?? "";
  const separateIssue = Boolean(separateInput?.checked);

  const expectedServerError = expectedServerValidationError({
    projectId,
    title,
    pageUrl,
    environment,
    description,
    dueDate,
  });
  const expectedCanonicalUrl = canonicalServerPageUrl(pageUrl);
  const isFileUrl = Boolean(expectedCanonicalUrl?.startsWith("file:"));
  const matchesActiveProofUrl = Boolean(
    expectedCanonicalUrl &&
      projectName === ACTIVE_PROOF_PROJECT &&
      normalizeProofPageUrl(expectedCanonicalUrl) === normalizeProofPageUrl(ACTIVE_PROOF_URL),
  );
  const expectedLinkedProofTitle =
    matchesActiveProofUrl && !separateIssue ? ACTIVE_PROOF_TITLE : null;

  return {
    busy: Boolean(submitBtn?.disabled),
    submitDisabled: Boolean(submitBtn?.disabled),
    closeDisabled: Boolean(closeBtn?.disabled),
    projectMenuOpen,
    htmlValid: form.checkValidity(),
    serverValid: expectedServerError === null,
    expectedServerError,
    projectId,
    projectName,
    title,
    expectedTitle: title.trim(),
    pageUrl,
    expectedCanonicalUrl,
    isFileUrl,
    matchesActiveProofUrl,
    expectedLinkedProofTitle,
    environment,
    expectedEnvironment: environment.trim(),
    description,
    descriptionExpectation: analyzeDescriptionInput(description),
    dueDate,
    separateIssue,
    errorText: errorEl?.textContent?.trim() ?? "",
  };
});

/**
 * Observational API telemetry via PerformanceResourceTiming. Excluded from the
 * Bombadil exploration state key so incrementing counts never distort search,
 * while remaining recorded in every trace snapshot for properties & coverage.
 */
const apiTelemetry = extract((state) => {
  const origin = state.window.location.origin;
  const entries = state.window.performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  let createFetchCount = 0;
  let latestCreateStatus: number | null = null;
  const unexpectedApiErrors: Array<{ path: string; status: number }> = [];

  for (const entry of entries) {
    if (entry.initiatorType !== "fetch" && entry.initiatorType !== "xmlhttprequest") continue;
    let parsed: URL;
    try {
      parsed = new URL(entry.name);
    } catch {
      continue;
    }
    if (parsed.origin !== origin || !parsed.pathname.startsWith("/api/")) continue;
    const status = typeof entry.responseStatus === "number" ? entry.responseStatus : 0;
    const isCreateEndpoint = parsed.pathname === "/api/reports" && parsed.search === "";

    if (isCreateEndpoint) {
      createFetchCount += 1;
      if (status > 0) latestCreateStatus = status;
      if (status >= 500 || (status >= 400 && status !== 400)) {
        unexpectedApiErrors.push({ path: parsed.pathname + parsed.search, status });
      }
    } else if (status >= 400) {
      unexpectedApiErrors.push({ path: parsed.pathname + parsed.search, status });
    }
  }

  return {
    createFetchCount,
    latestCreateStatus,
    unexpectedApiErrors,
    resourceBufferNearFull: entries.length >= 245,
  };
}).setStateKeyBehavior("excluded");

/**
 * Reachability audit for G06: checks that primary controls are rendered with
 * non-zero geometry and never clipped horizontally outside the viewport.
 */
const controlReachability = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const dialog = findNewIssueDialog(doc);

  if (!dialog) {
    const newIssueBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => !b.closest("dialog") && b.textContent?.trim() === "New issue",
    );
    const onIssuesRoute =
      state.window.location.pathname === "/issues" ||
      parseIssueId(state.window.location.pathname) !== null;
    return {
      scope: "page" as const,
      allReachable: !onIssuesRoute || isHorizontallyWithinViewport(newIssueBtn ?? null, win),
    };
  }

  const form = dialog.querySelector("form");
  const closeBtn = dialog.querySelector<HTMLButtonElement>("button.close");
  const submitBtn = form?.querySelector<HTMLButtonElement>("button:not([type='button'])") ?? null;
  const titleInput =
    form?.querySelector<HTMLInputElement>('input[placeholder="What needs attention?"]') ?? null;
  const urlInput = form?.querySelector<HTMLInputElement>('input[type="url"]') ?? null;
  const envInput = form?.querySelector<HTMLInputElement>('input[maxlength="80"]') ?? null;

  return {
    scope: "dialog" as const,
    allReachable:
      isHorizontallyWithinViewport(dialog, win) &&
      isHorizontallyWithinViewport(closeBtn, win) &&
      isHorizontallyWithinViewport(submitBtn, win) &&
      isHorizontallyWithinViewport(titleInput, win) &&
      isHorizontallyWithinViewport(urlInput, win) &&
      isHorizontallyWithinViewport(envInput, win),
  };
});

const lastActionSummary = extract((state) => {
  const action = state.lastAction;
  if (!action) {
    return {
      kind: "none",
      name: null as string | null,
      tag: null as string | null,
      keyCode: null as number | null,
    };
  }
  if (typeof action === "string") {
    return {
      kind: action,
      name: null as string | null,
      tag: null as string | null,
      keyCode: null as number | null,
    };
  }
  if ("Click" in action) {
    return {
      kind: "Click",
      name: action.Click.fingerprint.accessibleName ?? action.Click.fingerprint.textContent ?? null,
      tag: action.Click.fingerprint.tag ?? null,
      keyCode: null as number | null,
    };
  }
  if ("PressKey" in action) {
    return {
      kind: "PressKey",
      name: null as string | null,
      tag: null as string | null,
      keyCode: action.PressKey.code,
    };
  }
  if ("Custom" in action) {
    return {
      kind: "Custom",
      name: action.Custom.name,
      tag: null as string | null,
      keyCode: null as number | null,
    };
  }
  return {
    kind: Object.keys(action)[0] ?? "other",
    name: null as string | null,
    tag: null as string | null,
    keyCode: null as number | null,
  };
}).setStateKeyBehavior("excluded");

// Action-target extractors (excluded from state key so pixel coordinates don't
// inflate the exploration graph)
const pageControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const dialogOpen = Boolean(findNewIssueDialog(doc));
  const newIssueBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => !b.closest("dialog") && b.textContent?.trim() === "New issue",
  );
  const issuesNavLink = doc.querySelector<HTMLAnchorElement>('.primary-nav a[href="/issues"]');
  return {
    dialogOpen,
    onDetailPage: parseIssueId(state.window.location.pathname) !== null,
    newIssueButton: toClickTarget(newIssueBtn ?? null, doc, win),
    issuesNavLink: toClickTarget(issuesNavLink, doc, win),
  };
}).setStateKeyBehavior("excluded");

const dialogControls = extract((state): DialogControls | null => {
  const doc = state.document;
  const win = state.window;
  const dialog = findNewIssueDialog(doc);
  if (!dialog) return null;
  const form = dialog.querySelector("form");
  if (!form) return null;

  const closeBtn = dialog.querySelector<HTMLButtonElement>("button.close");
  const submitBtn = form.querySelector<HTMLButtonElement>("button:not([type='button'])");
  const combobox = form.querySelector<HTMLButtonElement>('button.fn-select[role="combobox"]');
  const openOptions = Array.from(
    dialog.querySelectorAll<HTMLElement>('.fn-select-menu:not([hidden]) [role="option"]'),
  )
    .map((el) => toClickTarget(el, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const titleEl = form.querySelector<HTMLInputElement>('input[placeholder="What needs attention?"]');
  const urlEl = form.querySelector<HTMLInputElement>('input[type="url"]');
  const envEl = form.querySelector<HTMLInputElement>('input[maxlength="80"]');
  const descEl = form.querySelector<HTMLTextAreaElement>("textarea");
  const checkboxEl = form.querySelector<HTMLInputElement>('input[type="checkbox"]');

  // Compute a guaranteed backdrop point outside the modal rect for C11.
  let backdropTarget: ClickTarget | null = null;
  const rect = dialog.getBoundingClientRect();
  if (rect.left > 8 && rect.top > 8) {
    const point = {
      x: Math.max(2, Math.floor(rect.left / 2)),
      y: Math.max(2, Math.floor(rect.top / 2)),
    };
    if (doc.elementFromPoint(point.x, point.y) === dialog) {
      backdropTarget = { fingerprint: getFingerprint(dialog), point };
    }
  }

  const active = doc.activeElement;
  let focusedField: DialogControls["focusedField"] = "other";
  if (active === titleEl) focusedField = "title";
  else if (active === urlEl) focusedField = "url";
  else if (active === envEl) focusedField = "environment";
  else if (active === descEl) focusedField = "description";

  return {
    closeButton: toClickTarget(closeBtn, doc, win),
    backdropTarget,
    submitButton: toClickTarget(submitBtn, doc, win),
    projectCombobox: toClickTarget(combobox, doc, win),
    projectOptions: openOptions,
    titleInput: toClickTarget(titleEl, doc, win),
    urlInput: toClickTarget(urlEl, doc, win),
    environmentInput: toClickTarget(envEl, doc, win),
    descriptionInput: toClickTarget(descEl, doc, win),
    separateCheckbox: toClickTarget(checkboxEl, doc, win),
    focusedField,
  };
}).setStateKeyBehavior("excluded");

// ---------------------------------------------------------------------------
// Custom actions for controls that raw keystrokes cannot handle reliably
// (locale-independent <input type="date">, clean field clearing, and multiline
// Markdown descriptions without submitting via Enter)
// ---------------------------------------------------------------------------

const setDueDateValue = registerCustomAction<[string]>(
  "setDueDateValue",
  async (document, _window, value) => {
    const dialog = findNewIssueDialog(document);
    const input = dialog?.querySelector<HTMLInputElement>('form input[type="date"]');
    if (!input || input.disabled) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  },
);

const setFieldValue = registerCustomAction<[string, string]>(
  "setFieldValue",
  async (document, _window, field, value) => {
    const dialog = findNewIssueDialog(document);
    const form = dialog?.querySelector("form");
    if (!form) return;
    let el: HTMLInputElement | HTMLTextAreaElement | null = null;
    if (field === "title") {
      el = form.querySelector<HTMLInputElement>('input[placeholder="What needs attention?"]');
    } else if (field === "url") {
      el = form.querySelector<HTMLInputElement>('input[type="url"]');
    } else if (field === "environment") {
      el = form.querySelector<HTMLInputElement>('input[maxlength="80"]');
    } else if (field === "description") {
      el = form.querySelector<HTMLTextAreaElement>("textarea");
    }
    if (!el || el.disabled) return;
    el.focus();
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  },
);

// ---------------------------------------------------------------------------
// Application-wide Temporal Properties (G03–G10)
// (G01, G02, G03-document, G04 are re-exported directly from Bombadil defaults)
// ---------------------------------------------------------------------------

/**
 * G03 (API): No same-origin /api/* fetch returns an unexpected HTTP error
 * (>= 500 anywhere, or >= 400 outside intentional 400 validation checks on
 * POST /api/reports).
 */
export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

/**
 * G05: Pages and open dialogs fit within all tested viewport widths without
 * unintended page-wide horizontal overflow (internal table/modal scrolling is
 * allowed).
 */
export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

/**
 * G06: Primary interactive controls ("New issue" button on issue views; Close,
 * Submit, and required inputs inside the open dialog) remain rendered and
 * horizontally within the viewport.
 */
export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * G07: Resizing the browser viewport while the "New issue" dialog is open
 * keeps the dialog open and preserves all seven form fields.
 */
export const g07_resizePreservesDraft = always(() => {
  const before = dialogForm.current;
  if (!before || before.busy) return true;
  return next(() => {
    if (lastActionSummary.current.kind !== "SetViewport") return true;
    const after = dialogForm.current;
    return after !== null && formFieldsEqual(before, after);
  });
});

/**
 * G08: The route pathname and rendered page content always agree.
 * - On /issues (unfiltered): no detail article is shown, and empty state vs
 *   issue rows match the nav badge count.
 * - On /issues/:id: #feedback-detail renders with non-empty title, project,
 *   environment, and a known status.
 */
export const g08_routeAndContentAgree = always(() => {
  const list = listState.current;
  const count = issueCount.current;
  if (list) {
    if (list.hasDetailArticle) return false;
    if (!list.hasActiveFilterQuery && count !== null) {
      if (count === 0) return list.rowCount === 0 && list.hasEmptyState;
      return list.rowCount > 0 && !list.hasEmptyState;
    }
    return true;
  }

  const id = currentIssueId.current;
  if (id) {
    const detail = detailState.current;
    if (!detail) return true; // transient while SvelteKit hydrates route
    return (
      detail.id === id &&
      detail.heading.length > 0 &&
      detail.projectName.length > 0 &&
      detail.environment.length > 0 &&
      ["open", "in_progress", "changes_required", "resolved"].includes(detail.status)
    );
  }

  return true;
});

// ---------------------------------------------------------------------------
// Issue Creation Temporal Properties (C01–C20)
// ---------------------------------------------------------------------------

/**
 * C01 & C13: A valid submission closes the dialog, navigates to a newly created
 * /issues/:id page, and increments the unfiltered unresolved issue count by
 * exactly +1 within 5 seconds.
 */
export const c01_validSubmissionCreatesOneIssue = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  const beforeCount = issueCount.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid || beforeCount === null) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        dialogForm.current === null &&
        detail !== null &&
        detail.id !== beforeIssueId &&
        issueCount.current === beforeCount + 1
      );
    }).within(5, "seconds");
  });
});

/**
 * C02, C03, C04, C05, C06, C07, C08, C16, C17 (Correlated on the same created
 * issue ID):
 * Verifies every field on the newly created issue detail record together so
 * independent checks can never accidentally observe different records.
 * Individual properties below also isolate specific rule violations clearly.
 */
export const c02_createdIssuePreservesProject = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        detail.projectName === form.projectName
      );
    }).within(5, "seconds");
  });
});

/**
 * C03: The created issue's heading matches the trimmed submitted title.
 */
export const c03_createdIssuePreservesTitle = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        detail.heading === form.expectedTitle
      );
    }).within(5, "seconds");
  });
});

/**
 * C04: The created issue preserves trimmed description content and rendered
 * Markdown semantics (task list checkboxes, links, bold/code formatting), or
 * renders "No description provided." when blank after trimming.
 */
export const c04_createdIssuePreservesDescription = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        descriptionMatchesDetail(form.descriptionExpectation, detail)
      );
    }).within(5, "seconds");
  });
});

/**
 * C05: The saved URL follows Pindrop's canonicalization rules (including
 * stripping #fragments on HTTP(S) URLs, and rendering local file actions for
 * file:/// URLs).
 */
export const c05_createdIssueNormalizesUrl = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid || !form.expectedCanonicalUrl) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      if (!detail || detail.id === beforeIssueId) return false;
      if (form.isFileUrl) {
        return detail.hasLegacyFileActions && detail.pageUrl === null;
      }
      return detail.pageUrl === form.expectedCanonicalUrl;
    }).within(5, "seconds");
  });
});

/**
 * C06: The created issue displays the trimmed submitted environment.
 */
export const c06_createdIssuePreservesEnvironment = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        detail.environment === form.expectedEnvironment
      );
    }).within(5, "seconds");
  });
});

/**
 * C07: The created issue's due date matches the selected calendar date
 * (including leap days and omitted empty due dates).
 */
export const c07_createdIssuePreservesDueDate = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        detail.dueDate === form.dueDate
      );
    }).within(5, "seconds");
  });
});

/**
 * C08: Every newly created issue starts with status "open".
 */
export const c08_createdIssueStartsOpen = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (!form || form.busy || !form.htmlValid || !form.serverValid) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return detail !== null && detail.id !== beforeIssueId && detail.status === "open";
    }).within(5, "seconds");
  });
});

/**
 * C09a (Client HTML5 validation): Submitting a form that violates HTML5
 * constraints keeps the dialog open, leaves route and issue count unchanged,
 * and never dispatches a POST /api/reports request.
 */
export const c09a_htmlInvalidSubmissionBlocked = always(() => {
  const form = dialogForm.current;
  const beforeCount = issueCount.current;
  const beforePath = currentPath.current;
  const beforeFetches = apiTelemetry.current.createFetchCount;
  if (!form || form.busy || form.htmlValid || beforeCount === null) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return (
      dialogForm.current !== null &&
      currentPath.current === beforePath &&
      issueCount.current === beforeCount &&
      apiTelemetry.current.createFetchCount === beforeFetches
    );
  });
});

/**
 * C09b (Server validation): Submitting values that pass HTML5 constraints but
 * violate server policy completes a fresh HTTP 400 round-trip to POST
 * /api/reports, keeps the dialog open, displays the exact expected validation
 * alert within 5 seconds, and leaves route and issue count unchanged.
 */
export const c09b_serverInvalidSubmissionRejected = always(() => {
  const form = dialogForm.current;
  const beforeCount = issueCount.current;
  const beforePath = currentPath.current;
  const beforeFetches = apiTelemetry.current.createFetchCount;
  const bufferNearFull = apiTelemetry.current.resourceBufferNearFull;
  if (
    !form ||
    form.busy ||
    !form.htmlValid ||
    form.serverValid ||
    !form.expectedServerError ||
    beforeCount === null
  ) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const after = dialogForm.current;
      const telemetry = apiTelemetry.current;
      const freshRoundTrip =
        bufferNearFull ||
        (telemetry.createFetchCount > beforeFetches && telemetry.latestCreateStatus === 400);
      return (
        after !== null &&
        !after.busy &&
        after.errorText === form.expectedServerError &&
        freshRoundTrip &&
        currentPath.current === beforePath &&
        issueCount.current === beforeCount
      );
    }).within(5, "seconds");
  });
});

/**
 * C10: Any rejected submission (HTML5 or server-side) preserves all seven
 * user-entered form fields intact.
 */
export const c10_rejectedSubmissionPreservesDraft = always(() => {
  const before = dialogForm.current;
  if (!before || before.busy || (before.htmlValid && before.serverValid)) return true;

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    if (!before.htmlValid) {
      const after = dialogForm.current;
      return after !== null && formFieldsEqual(before, after);
    }
    return eventually(() => {
      const after = dialogForm.current;
      return after !== null && !after.busy && after.errorText.length > 0 && formFieldsEqual(before, after);
    }).within(5, "seconds");
  });
});

/**
 * C11: Cancelling the dialog via any supported dismissal method (Close button,
 * Escape key when the project menu is closed, or clicking the modal backdrop)
 * closes the dialog within 2 seconds without creating an issue or changing
 * the route.
 */
export const c11_cancellingDialogCreatesNoIssue = always(() => {
  const form = dialogForm.current;
  const beforeCount = issueCount.current;
  const beforePath = currentPath.current;
  if (!form || form.busy || form.projectMenuOpen || beforeCount === null) return true;

  return next(() => {
    if (!isDismissAction(lastActionSummary.current)) return true;
    return eventually(
      () =>
        dialogForm.current === null &&
        currentPath.current === beforePath &&
        issueCount.current === beforeCount,
    ).within(2, "seconds");
  });
});

/**
 * C14 / G10: Reloading a created issue's detail page preserves its identity
 * and all displayed fields (title, project, environment, status, due date,
 * URL, description, and parent proof link).
 */
export const c14_createdIssueSurvivesReload = always(() => {
  const before = detailState.current;
  if (!before || dialogForm.current !== null) return true;

  return next(() => {
    if (lastActionSummary.current.kind !== "Reload") return true;
    return eventually(() => {
      const after = detailState.current;
      return (
        after !== null &&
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
    }).within(5, "seconds");
  });
});

/**
 * C16: Separate issues (or issues whose project/URL do not match an active
 * proof) are created as standalone issues with no parent proof card.
 */
export const c16_separateIssueRemainsIndependentOfProof = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (
    !form ||
    form.busy ||
    !form.htmlValid ||
    !form.serverValid ||
    form.expectedLinkedProofTitle !== null
  ) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return detail !== null && detail.id !== beforeIssueId && detail.parentProofTitle === null;
    }).within(5, "seconds");
  });
});

/**
 * C17: An ordinary issue (separateIssue unchecked) whose project and normalized
 * page URL match an active proof links to that proof automatically.
 */
export const c17_matchingIssueLinksToActiveProof = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  if (
    !form ||
    form.busy ||
    !form.htmlValid ||
    !form.serverValid ||
    form.expectedLinkedProofTitle === null
  ) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        detail !== null &&
        detail.id !== beforeIssueId &&
        detail.parentProofTitle === form.expectedLinkedProofTitle
      );
    }).within(5, "seconds");
  });
});

/**
 * C18: Because this unfiltered creation workflow only adds open issues (never
 * deletes, resolves, or filters them), the Issues nav badge count never
 * decreases and never jumps by more than +1 in a single transition.
 */
export const c18_navBadgeMonotonicInUnfilteredWorkflow = always(() => {
  const before = issueCount.current;
  if (before === null) return true;
  return next(() => {
    const after = issueCount.current;
    if (after === null) return true;
    return after >= before && after <= before + 1;
  });
});

/**
 * C19: Whenever the dialog is in its saving (`busy`) state, both the submit
 * button and the Close button are disabled to prevent duplicate clicks and
 * accidental dismissal.
 */
export const c19_savingLocksSubmitAndClose = always(() => {
  const form = dialogForm.current;
  if (!form || !form.busy) return true;
  return form.submitDisabled && form.closeDisabled;
});

/**
 * C20: Correcting a previously rejected submission (while an error alert is
 * visible) and resubmitting valid values closes the dialog and creates the
 * issue successfully within 5 seconds.
 */
export const c20_recoveringAfterRejectionSucceeds = always(() => {
  const form = dialogForm.current;
  const beforeIssueId = currentIssueId.current;
  const beforeCount = issueCount.current;
  if (
    !form ||
    form.busy ||
    form.errorText.length === 0 ||
    !form.htmlValid ||
    !form.serverValid ||
    beforeCount === null
  ) {
    return true;
  }

  return next(() => {
    if (!isCreateSubmitAction(lastActionSummary.current)) return true;
    return eventually(() => {
      const detail = detailState.current;
      return (
        dialogForm.current === null &&
        detail !== null &&
        detail.id !== beforeIssueId &&
        issueCount.current === beforeCount + 1
      );
    }).within(5, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Action generators (scoped to issue creation, separated by intent so typing,
// clearing, optional enrichment, valid/invalid submission, and dismissal can
// be tuned independently)
// ---------------------------------------------------------------------------

const openOrReturnActions = actions(() => {
  const ctrl = pageControls.current;
  if (ctrl.dialogOpen) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.newIssueButton) {
    list.push({ Click: ctrl.newIssueButton });
  }
  if (ctrl.onDetailPage && ctrl.issuesNavLink) {
    list.push({ Click: ctrl.issuesNavLink });
  }
  return list;
});

const dialogProjectOptionClick = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length === 0) return [];
  return ctrl.projectOptions.map((opt): ActionTemplate => ({ Click: opt }));
});

const dialogRequiredFocusClicks = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.titleInput && !form.title && ctrl.focusedField !== "title") {
    list.push({ Click: ctrl.titleInput });
  }
  if (ctrl.urlInput && !form.pageUrl && ctrl.focusedField !== "url") {
    list.push({ Click: ctrl.urlInput });
  }
  if (ctrl.environmentInput && !form.environment && ctrl.focusedField !== "environment") {
    list.push({ Click: ctrl.environmentInput });
  }
  return list;
});

const dialogFillEmptyTitle = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  if (ctrl.focusedField !== "title" || form.title.length > 0) return [];
  return weighted([
    [5, { TypeText: { text: { Regexp: "[A-Za-z0-9][A-Za-z0-9 _:-]{3,32}" } } }],
    [3, { TypeText: { text: { Regexp: "  [A-Za-z]{4,10} [0-9]{1,3}  " } } }],
    [2, { TypeText: { text: { Regexp: "Checkout [A-Za-z]{3,8} issue [0-9]{1,3}" } } }],
    // Server-invalid whitespace-only title (passes HTML5 required)
    [2, { TypeText: { text: { Regexp: " {2,5}" } } }],
  ]).generate();
});

function literalRegexp(value: string): { Regexp: string } {
  return { Regexp: value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") };
}

const dialogFillEmptyUrl = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  if (ctrl.focusedField !== "url" || form.pageUrl.length > 0) return [];
  return weighted([
    // Active-proof-matching URLs (exact, trailing slash, and with #fragment)
    [6, { TypeText: { text: literalRegexp(ACTIVE_PROOF_URL) } }],
    [4, { TypeText: { text: literalRegexp(`${ACTIVE_PROOF_URL}/`) } }],
    [6, { TypeText: { text: literalRegexp(`${ACTIVE_PROOF_URL}#payment-step`) } }],
    // Non-matching query variant on the proof path
    [2, { TypeText: { text: literalRegexp(`${ACTIVE_PROOF_URL}?step=2`) } }],
    // General valid HTTP(S) URLs with optional #fragment
    [
      4,
      {
        TypeText: {
          text: {
            Regexp: "https://[a-z]{3,9}\\.example\\.test/[a-z0-9/_-]{1,16}(#[a-z0-9-]{2,8})?",
          },
        },
      },
    ],
    [
      2,
      {
        TypeText: {
          text: {
            Regexp: "http://[a-z]{3,7}\\.example\\.test:[0-9]{4}/[a-z]{2,8}",
          },
        },
      },
    ],
    // Valid local file:/// URL
    [
      3,
      {
        TypeText: {
          text: {
            Regexp: "file:///[a-z]{3,8}/[a-z0-9_-]{2,10}\\.(html|pdf|png)",
          },
        },
      },
    ],
    // Server-rejected URLs (pass HTML5 <input type="url">)
    [2, { TypeText: { text: { Regexp: "ftp://[a-z]{3,7}\\.example\\.test/[a-z]{2,8}" } } }],
    [
      2,
      {
        TypeText: {
          text: {
            Regexp: "https://[a-z]{2,4}:[a-z]{2,4}@example\\.test/[a-z]{2,6}",
          },
        },
      },
    ],
    // HTML5-invalid non-URL text
    [2, { TypeText: { text: { Regexp: "not-a-url-[a-z]{2,6}" } } }],
  ]).generate();
});

const dialogFillEmptyEnvironment = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  if (ctrl.focusedField !== "environment" || form.environment.length > 0) return [];
  return weighted([
    [5, { TypeText: { text: { Regexp: "(production|staging|preview|local|qa-[0-9]{1,2})" } } }],
    [3, { TypeText: { text: { Regexp: "  [a-z]{3,8}  " } } }],
    // Server-invalid whitespace-only environment
    [2, { TypeText: { text: { Regexp: " {2,4}" } } }],
  ]).generate();
});

const dialogFillEmptyDescription = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  if (ctrl.focusedField !== "description" || form.description.length > 0) return [];
  return weighted([
    // Plain text descriptions
    [5, { TypeText: { text: { Regexp: "Observed [a-z]{4,10} shift on [a-z]{4,10} view\\." } } }],
    [4, setFieldValue("description", "  Checkout CTA overlaps summary on narrow screens.  ")],
    // Markdown task list (multiline via custom action so Enter never submits)
    [
      4,
      setFieldValue(
        "description",
        "- [ ] Verify mobile checkout spacing\n- [x] Confirm desktop alignment",
      ),
    ],
    // Markdown link
    [
      3,
      setFieldValue(
        "description",
        "See [checkout spec](https://docs.example.test/checkout) for expected spacing.",
      ),
    ],
    // Markdown bold + inline code
    [
      3,
      setFieldValue(
        "description",
        "**Urgent:** inspect `submitOrder` handler when retrying.",
      ),
    ],
    // Whitespace-only description (trims to blank -> placeholder)
    [2, setFieldValue("description", "   ")],
  ]).generate();
});

const dialogFocusDescription = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  if (!ctrl.descriptionInput || form.description.length > 0 || ctrl.focusedField === "description") {
    return [];
  }
  const requiredPopulated =
    form.title.trim().length > 0 &&
    form.pageUrl.trim().length > 0 &&
    form.environment.trim().length > 0;
  return requiredPopulated ? [{ Click: ctrl.descriptionInput }] : [];
});

const dialogToggleSeparateIssue = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0 || !ctrl.separateCheckbox) {
    return [];
  }
  // Prioritize toggling separate-issue when the URL matches the active proof so
  // both C16 (opt-out) and C17 (auto-link) get exercised cleanly.
  if (!form.matchesActiveProofUrl && form.separateIssue) {
    return [{ Click: ctrl.separateCheckbox }];
  }
  return [{ Click: ctrl.separateCheckbox }];
});

const dialogOpenProjectCombobox = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0 || !ctrl.projectCombobox) {
    return [];
  }
  return [{ Click: ctrl.projectCombobox }];
});

/**
 * Separate, lower-weight clearing/repair generator so populated drafts are not
 * constantly erased, while still testing empty-field edits and C20 error
 * recovery.
 */
const dialogClearOrRepairField = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];

  // When a server validation error is currently displayed, offer direct repair
  // of the invalid field so C20 (recovery after rejection) is reliably exercised.
  if (form.errorText.length > 0 && !form.serverValid) {
    const repairs: ActionTemplate[] = [];
    if (form.expectedServerError === "Invalid title") {
      repairs.push(setFieldValue("title", "Recovered issue title"));
    } else if (form.expectedServerError === "Invalid environment") {
      repairs.push(setFieldValue("environment", "staging"));
    } else if (
      form.expectedServerError === "Only HTTP(S) or file URLs allowed" ||
      form.expectedServerError === "Invalid page URL"
    ) {
      repairs.push(setFieldValue("url", "https://recovered.example.test/checkout#fixed"));
    }
    if (repairs.length > 0) return repairs;
  }

  const clears: ActionTemplate[] = [];
  if (form.title.length > 0) clears.push(setFieldValue("title", ""));
  if (form.pageUrl.length > 0) clears.push(setFieldValue("url", ""));
  if (form.environment.length > 0) clears.push(setFieldValue("environment", ""));
  if (form.description.length > 0) clears.push(setFieldValue("description", ""));
  return clears;
});

const dueDateActions = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  const candidates = ["", "2026-01-15", "2027-06-30", "2028-02-29", "2030-12-31"];
  return candidates
    .filter((value) => value !== form.dueDate)
    .map((value) => setDueDateValue(value));
});

const dialogSubmitValidAction = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (
    !ctrl ||
    !form ||
    form.busy ||
    ctrl.projectOptions.length > 0 ||
    !ctrl.submitButton ||
    !form.htmlValid ||
    !form.serverValid
  ) {
    return [];
  }
  return [{ Click: ctrl.submitButton }];
});

const dialogSubmitInvalidAction = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (
    !ctrl ||
    !form ||
    form.busy ||
    ctrl.projectOptions.length > 0 ||
    !ctrl.submitButton ||
    (form.htmlValid && form.serverValid)
  ) {
    return [];
  }
  return [{ Click: ctrl.submitButton }];
});

const dialogDismissActions = actions(() => {
  const ctrl = dialogControls.current;
  const form = dialogForm.current;
  if (!ctrl || !form || form.busy || ctrl.projectOptions.length > 0) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.closeButton) list.push({ Click: ctrl.closeButton });
  list.push({ PressKey: { code: 27 } });
  if (ctrl.backdropTarget) list.push({ Click: ctrl.backdropTarget });
  return list;
});

const detailReloadAction = actions(() => {
  const ctrl = pageControls.current;
  const last = lastActionSummary.current;
  if (ctrl.dialogOpen || !ctrl.onDetailPage || last.kind === "Reload") return [];
  return ["Reload"];
});

const targetViewportActions = actions(() => {
  const current = viewportSize.current;
  return TARGET_VIEWPORTS.filter(
    (vp) => vp.width !== current.width || vp.height !== current.height,
  ).map((vp): ActionTemplate => ({ SetViewport: vp }));
});

export const createIssueActions = weighted([
  [35, openOrReturnActions],
  [70, dialogProjectOptionClick],
  [60, dialogRequiredFocusClicks],
  [85, dialogFillEmptyTitle],
  [85, dialogFillEmptyUrl],
  [50, dialogFillEmptyEnvironment],
  [85, dialogFillEmptyDescription],
  [48, dialogFocusDescription],
  [14, dialogToggleSeparateIssue],
  [10, dialogOpenProjectCombobox],
  [10, dialogClearOrRepairField],
  [10, dueDateActions],
  [75, dialogSubmitValidAction],
  [16, dialogSubmitInvalidAction],
  [5, dialogDismissActions],
  [16, detailReloadAction],
  [4, targetViewportActions],
  [2, viewports],
  [2, scroll],
]);
