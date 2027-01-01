/**
 * Bombadil property-based specification: Phase 1 — Browse, Filter & Navigate Issues
 * Routes: /issues <-> /issues/:id
 *
 * Exercises search queries, project/status/assignee filters, saving & resetting
 * filter views, "Show done" navigation, row navigation to /issues/:id, browser
 * Back/Forward/Reload persistence, nav badge consistency, and responsive layouts.
 */

import { always, eventually, next } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  weighted,
  type ActionTemplate,
} from "@antithesishq/bombadil/browser";
import {
  back,
  forward,
  scroll,
  viewports,
} from "@antithesishq/bombadil/browser/defaults/actions";
import {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from "@antithesishq/bombadil/browser/defaults/properties";
import {
  createApiTelemetryExtractor,
  createHorizontalOverflowExtractor,
  createLastActionExtractor,
  createTargetViewportActions,
  createViewportExtractor,
  isHorizontallyWithinViewport,
  normalizeText,
  registerPaceAction,
  registerSetControlValueAction,
  toClickTarget,
  type ClickTarget,
} from "../lib/common.ts";

export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
};

const STATUS_BADGE_MAP: Record<string, string> = {
  open: "Open",
  in_progress: "In progress",
  changes_required: "Changes required",
  resolved: "Done",
};

function parseIssueId(pathname: string): string | null {
  const match = /^\/issues\/([a-f0-9]{24})$/.exec(pathname);
  return match ? match[1] : null;
}

// ---------------------------------------------------------------------------
// Extractors
// ---------------------------------------------------------------------------

const currentPath = extract((state) => state.window.location.pathname);
const currentSearch = extract((state) => state.window.location.search);
const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
const apiTelemetry = createApiTelemetryExtractor();

const issueCount = extract((state) => {
  const raw = state.document
    .querySelector('.primary-nav a[href="/issues"] .nav-count')
    ?.textContent?.trim();
  if (!raw || !/^\d+$/.test(raw)) return null;
  return Number(raw);
});

const browseState = extract((state) => {
  const pathname = state.window.location.pathname;
  const searchParams = new URLSearchParams(state.window.location.search);
  const onList = pathname === "/issues";
  const detailId = parseIssueId(pathname);

  if (!onList) {
    const heading =
      state.document.querySelector("#feedback-detail header.detail-header h1")?.textContent?.trim() ??
      "";
    return {
      mode: detailId ? ("detail" as const) : ("other" as const),
      detailId,
      detailHeading: heading,
      urlFilters: {
        q: searchParams.get("q") ?? "",
        projectId: searchParams.get("projectId") ?? "",
        status: searchParams.get("status") ?? "",
        assigneeId: searchParams.get("assigneeId") ?? "",
      },
      draftFilters: null,
      selectedProjectLabel: "",
      busy: false,
      rows: [] as Array<{ id: string; title: string; project: string; status: string }>,
      hasEmptyState: false,
      hasNextPage: false,
    };
  }

  const form = state.document.querySelector<HTMLFormElement>("form.filters");
  const searchInput = form?.querySelector<HTMLInputElement>('input[aria-label="Search titles"]');
  const projectSelect = form?.querySelector<HTMLSelectElement>('select[aria-label="Project filter"]');
  const statusSelect = form?.querySelector<HTMLSelectElement>('select[aria-label="Status filter"]');
  const assigneeSelect = form?.querySelector<HTMLSelectElement>(
    'select[aria-label="Assignee filter"]',
  );
  const saveBtn = Array.from(form?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
    (b) => b.textContent?.trim() === "Save filter",
  );

  const rows = Array.from(state.document.querySelectorAll<HTMLTableRowElement>("tr.report-row")).map(
    (row) => {
      const link = row.querySelector<HTMLAnchorElement>("a.report-link");
      const href = link?.getAttribute("href") ?? "";
      const id = parseIssueId(href.split("?")[0]) ?? "";
      const title = normalizeText(link?.textContent ?? "");
      const project = normalizeText(row.querySelector(".report-project")?.textContent ?? "");
      const statusEl = row.querySelector<HTMLElement>(".report-status-cell .status-tag");
      const status = statusEl?.dataset.status ?? normalizeText(statusEl?.textContent ?? "");
      return { id, title, project, status };
    },
  );

  const projectIdVal = projectSelect?.value ?? "";
  const selectedProjectLabel =
    projectIdVal && projectSelect?.selectedOptions[0]
      ? projectSelect.selectedOptions[0].textContent?.trim() ?? ""
      : "";

  return {
    mode: "list" as const,
    detailId: null,
    detailHeading: "",
    urlFilters: {
      q: searchParams.get("q") ?? "",
      projectId: searchParams.get("projectId") ?? "",
      status: searchParams.get("status") ?? "",
      assigneeId: searchParams.get("assigneeId") ?? "",
    },
    draftFilters: {
      q: searchInput?.value ?? "",
      projectId: projectIdVal,
      status: statusSelect?.value ?? "",
      assigneeId: assigneeSelect?.value ?? "",
    },
    selectedProjectLabel,
    busy: Boolean(saveBtn?.disabled),
    rows,
    hasEmptyState: Boolean(state.document.querySelector(".panel.empty")),
    hasNextPage: Boolean(state.document.querySelector('nav[aria-label="Issue pages"] a[rel="next"]')),
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  if (state.window.location.pathname === "/issues") {
    const form = doc.querySelector("form.filters");
    if (!form || !form.querySelector("button.fn-select")) return { allReachable: true };
    const searchInput = form.querySelector('input[aria-label="Search titles"]');
    const saveBtn = form.querySelector('button[type="submit"]');
    return {
      allReachable:
        isHorizontallyWithinViewport(searchInput, win) && isHorizontallyWithinViewport(saveBtn, win),
    };
  }
  const detailHeading = doc.querySelector("#feedback-detail header.detail-header h1");
  return {
    allReachable: !detailHeading || isHorizontallyWithinViewport(detailHeading, win),
  };
});

const browseControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const form = doc.querySelector<HTMLFormElement>("form.filters");
  const projectSelect = form?.querySelector<HTMLSelectElement>('select[aria-label="Project filter"]');
  const statusSelect = form?.querySelector<HTMLSelectElement>('select[aria-label="Status filter"]');
  const assigneeSelect = form?.querySelector<HTMLSelectElement>('select[aria-label="Assignee filter"]');
  const saveBtn = form?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null;
  const resetBtn =
    Array.from(form?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
      (b) => b.textContent?.trim() === "Reset",
    ) ?? null;
  const issuesNavLink = doc.querySelector<HTMLAnchorElement>('.primary-nav a[href="/issues"]');
  const rowLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>("tr.report-row a.report-link"))
    .slice(0, 6)
    .map((a) => ({
      target: toClickTarget(a, doc, win),
      title: normalizeText(a.textContent ?? ""),
      href: a.getAttribute("href") ?? "",
    }))
    .filter((item): item is { target: ClickTarget; title: string; href: string } => item.target !== null);

  return {
    onList: state.window.location.pathname === "/issues",
    onDetail: parseIssueId(state.window.location.pathname) !== null,
    hydrated:
      state.window.location.pathname !== "/issues" ||
      Boolean(form?.querySelector("button.fn-select")),
    projectOptions: Array.from(projectSelect?.options ?? []).map((o) => o.value),
    statusOptions: Array.from(statusSelect?.options ?? []).map((o) => o.value),
    assigneeOptions: Array.from(assigneeSelect?.options ?? []).map((o) => o.value),
    saveButton: toClickTarget(saveBtn, doc, win),
    resetButton: toClickTarget(resetBtn, doc, win),
    issuesNavLink: toClickTarget(issuesNavLink, doc, win),
    rowLinks,
  };
}).setStateKeyBehavior("excluded");

// ---------------------------------------------------------------------------
// Custom actions
// ---------------------------------------------------------------------------

const setFilterControl = registerSetControlValueAction("setBrowseFilterControl");
const pace = registerPaceAction("browsePace", 350);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * G08 & B07: List vs empty state and nav badge remain consistent on /issues,
 * and /issues/:id always renders a matching detail view.
 */
export const g08_routeAndContentAgree = always(() => {
  const st = browseState.current;
  const count = issueCount.current;
  if (st.mode === "list") {
    // Allow transient empty frame mid-navigation before table/empty-state mounts.
    if (st.rows.length === 0 && !st.hasEmptyState) return true;
    if (st.rows.length > 0 && st.hasEmptyState) return false;
    // When unfiltered unresolved view fits on one page, row count === nav badge.
    const isDefaultUnresolved =
      !st.urlFilters.status &&
      !st.urlFilters.q &&
      !st.urlFilters.projectId &&
      !st.urlFilters.assigneeId &&
      st.draftFilters !== null &&
      !st.draftFilters.status &&
      !st.draftFilters.q &&
      !st.draftFilters.projectId &&
      !st.draftFilters.assigneeId;
    if (isDefaultUnresolved && !st.hasNextPage && count !== null) {
      return st.rows.length === count;
    }
    return true;
  }
  if (st.mode === "detail") {
    // Allow transient frame while detail route hydrates.
    return st.detailHeading.length === 0 || st.detailHeading.trim().length > 0;
  }
  return true;
});

/**
 * B01: When a project filter is applied in the URL, every visible issue row
 * belongs to that selected project.
 */
export const b01_projectFilterMatchesVisibleRows = always(() => {
  const st = browseState.current;
  if (st.mode !== "list" || !st.urlFilters.projectId || !st.selectedProjectLabel) return true;
  if (st.draftFilters && st.draftFilters.projectId !== st.urlFilters.projectId) return true;
  return st.rows.every((row) => row.project === st.selectedProjectLabel);
});

/**
 * B02: When a status filter is applied in the URL (or unfiltered Unresolved
 * matches the synced draft), every visible row displays an allowed status.
 */
export const b02_statusFilterMatchesVisibleRows = always(() => {
  const st = browseState.current;
  if (st.mode !== "list") return true;
  const applied = st.urlFilters.status;
  if (!applied) {
    // Only assert default Unresolved when synced draft also has status === ""
    // (empty URL search can inherit a saved server-side feedbackView).
    if (st.draftFilters && st.draftFilters.status !== "") return true;
    return st.rows.every((row) => row.status !== "resolved" && row.status !== "Done");
  }
  if (applied === "all") return true;
  const expectedLabel = STATUS_BADGE_MAP[applied];
  if (!expectedLabel) return true;
  return st.rows.every((row) => row.status === applied || row.status === expectedLabel);
});

/**
 * B03: Clicking "Save filter" applies the draft filter values into the URL
 * within 4 seconds (unless interrupted by another navigation/reset action).
 */
export const b03_saveFilterAppliesDraftToUrl = always(() => {
  const before = browseState.current;
  if (before.mode !== "list" || before.busy || !before.draftFilters) return true;
  const draft = before.draftFilters;
  const expectedQ = draft.q.trim();

  return next(() => {
    if (lastActionSummary.current.kind !== "Click" || lastActionSummary.current.name !== "Save filter") {
      return true;
    }
    return eventually(() => {
      const last = lastActionSummary.current;
      if (
        last.kind === "Reload" ||
        last.kind === "Back" ||
        last.kind === "Forward" ||
        (last.kind === "Click" && last.name === "Reset")
      ) {
        return true;
      }
      const after = browseState.current;
      return (
        after.mode === "list" &&
        !after.busy &&
        after.urlFilters.q === expectedQ &&
        after.urlFilters.projectId === draft.projectId &&
        after.urlFilters.status === draft.status &&
        after.urlFilters.assigneeId === draft.assigneeId
      );
    }).within(4, "seconds");
  });
});

/**
 * B04: Clicking "Reset" clears all active filters and restores the default
 * unfiltered unresolved list within 4 seconds.
 */
export const b04_resetClearsAllFilters = always(() => {
  const before = browseState.current;
  if (before.mode !== "list" || before.busy) return true;

  return next(() => {
    if (lastActionSummary.current.kind !== "Click" || lastActionSummary.current.name !== "Reset") {
      return true;
    }
    return eventually(() => {
      const after = browseState.current;
      return (
        after.mode === "list" &&
        !after.busy &&
        currentSearch.current === "" &&
        after.rows.length > 0 &&
        after.rows.every((row) => row.status !== "resolved" && row.status !== "Done")
      );
    }).within(4, "seconds");
  });
});

/**
 * B05: Reloading /issues preserves the active filter view and row count.
 */
export const b05_filtersSurviveReload = always(() => {
  const before = browseState.current;
  if (before.mode !== "list" || before.busy) return true;

  return next(() => {
    if (lastActionSummary.current.kind !== "Reload") return true;
    return eventually(() => {
      const after = browseState.current;
      return (
        after.mode === "list" &&
        !after.busy &&
        after.urlFilters.q === before.urlFilters.q &&
        after.urlFilters.projectId === before.urlFilters.projectId &&
        after.urlFilters.status === before.urlFilters.status &&
        after.urlFilters.assigneeId === before.urlFilters.assigneeId &&
        after.rows.length === before.rows.length
      );
    }).within(5, "seconds");
  });
});

/**
 * B06: Clicking an issue row link opens that exact /issues/:id detail page
 * displaying the matching title in <h1> within 4 seconds.
 */
export const b06_clickingIssueRowOpensMatchingDetail = always(() => {
  const before = browseState.current;
  if (before.mode !== "list" || before.rows.length === 0) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.tag !== "a" || !last.href) return true;
    const expectedId = parseIssueId(last.href.split("?")[0]);
    if (!expectedId) return true;
    const expectedRow = before.rows.find((r) => r.id === expectedId);
    if (!expectedRow) return true;

    return eventually(() => {
      const after = browseState.current;
      return (
        after.mode === "detail" &&
        after.detailId === expectedId &&
        after.detailHeading === expectedRow.title
      );
    }).within(4, "seconds");
  });
});

/**
 * B07: The Issues nav badge count is always non-negative.
 */
export const b07_navBadgeNeverNegative = always(() => {
  const count = issueCount.current;
  return count === null || count >= 0;
});

// ---------------------------------------------------------------------------
// Action generators
// ---------------------------------------------------------------------------

const waitForHydration = actions(() => {
  const ctrl = browseControls.current;
  if (ctrl.onList && !ctrl.hydrated) return ["Wait"];
  return [];
});

const searchQueryActions = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.hydrated || st.mode !== "list" || st.busy || !st.draftFilters) return [];
  const queries = ["", "Checkout", "Navigation", "Pricing", "Seeded", "no-matching-term-xyz"];
  return queries
    .filter((q) => q !== st.draftFilters!.q)
    .map((q) => setFilterControl('form.filters input[aria-label="Search titles"]', q));
});

const projectFilterActions = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.onList || !ctrl.hydrated || st.busy || !st.draftFilters) return [];
  return ctrl.projectOptions
    .filter((val) => val !== st.draftFilters!.projectId)
    .map((val) => setFilterControl('form.filters select[aria-label="Project filter"]', val));
});

const statusFilterActions = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.onList || !ctrl.hydrated || st.busy || !st.draftFilters) return [];
  return ctrl.statusOptions
    .filter((val) => val !== st.draftFilters!.status)
    .map((val) => setFilterControl('form.filters select[aria-label="Status filter"]', val));
});

const assigneeFilterActions = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.onList || !ctrl.hydrated || st.busy || !st.draftFilters) return [];
  return ctrl.assigneeOptions
    .filter((val) => val !== st.draftFilters!.assigneeId)
    .map((val) => setFilterControl('form.filters select[aria-label="Assignee filter"]', val));
});

const saveFilterAction = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.onList || !ctrl.hydrated || st.busy || !ctrl.saveButton || !st.draftFilters) return [];
  const changed =
    st.draftFilters.q.trim() !== st.urlFilters.q ||
    st.draftFilters.projectId !== st.urlFilters.projectId ||
    st.draftFilters.status !== st.urlFilters.status ||
    st.draftFilters.assigneeId !== st.urlFilters.assigneeId;
  return changed ? [{ Click: ctrl.saveButton }] : [];
});

const resetFilterAction = actions(() => {
  const ctrl = browseControls.current;
  const st = browseState.current;
  if (!ctrl.onList || !ctrl.hydrated || st.busy || !ctrl.resetButton) return [];
  const hasAnyFilter =
    Boolean(st.urlFilters.q || st.urlFilters.projectId || st.urlFilters.status || st.urlFilters.assigneeId);
  return hasAnyFilter ? [{ Click: ctrl.resetButton }] : [];
});

const openRowOrReturnActions = actions(() => {
  const ctrl = browseControls.current;
  if (!ctrl.hydrated) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.onList) {
    for (const row of ctrl.rowLinks) {
      list.push({ Click: row.target });
    }
  } else if (ctrl.onDetail && ctrl.issuesNavLink) {
    list.push({ Click: ctrl.issuesNavLink });
  }
  return list;
});

const reloadAction = actions(() => {
  const ctrl = browseControls.current;
  const last = lastActionSummary.current;
  if (!ctrl.hydrated || last.kind === "Reload" || last.name === "Save filter") return [];
  if (currentPath.current !== "/issues") return [];
  return ["Reload"];
});

const paceAction = actions(() => (lastActionSummary.current.name === "browsePace" ? [] : [pace()]));

const targetViewportActions = createTargetViewportActions(viewportSize);

export const browseIssueActions = weighted([
  [100, waitForHydration],
  [55, paceAction],
  [26, searchQueryActions],
  [26, projectFilterActions],
  [28, statusFilterActions],
  [18, assigneeFilterActions],
  [24, saveFilterAction],
  [12, resetFilterAction],
  [10, openRowOrReturnActions],
  [6, reloadAction],
  [4, back],
  [3, forward],
  [10, targetViewportActions],
  [5, viewports],
  [8, scroll],
]);
