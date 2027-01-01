/**
 * Bombadil property-based specification: Phase 2 — Proofs Workflow
 * Routes: /proofs <-> /proofs/:id
 *
 * Exercises listing & filtering proofs, creating new proofs via the "New proof"
 * dialog (valid URLs, invalid URLs, cancellation), opening /proofs/:id,
 * editing proof notes, status & approval blocking, posting comments &
 * requesting changes, reload persistence, and responsive layouts.
 */

import { always, eventually, next } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  weighted,
  type ActionTemplate,
} from "@antithesishq/bombadil/browser";
import { scroll, viewports } from "@antithesishq/bombadil/browser/defaults/actions";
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
  findOpenDialog,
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

function parseProofId(pathname: string): string | null {
  const m = /^\/proofs\/([a-f0-9]{24})$/.exec(pathname);
  return m ? m[1] : null;
}

const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
// Allow expected 400 validation errors on POST /api/proofs and 409 conflicts on PATCH.
const apiTelemetry = createApiTelemetryExtractor(
  (pathname, _search, status) =>
    (pathname === "/api/proofs" && status === 400) ||
    (/^\/api\/proofs\/[a-f0-9]{24}$/.test(pathname) && status === 409),
);

const proofState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const dialog = findOpenDialog(doc, "New proof");
  const proofId = parseProofId(pathname);

  if (dialog) {
    const titleInput = dialog.querySelector<HTMLInputElement>('input[maxlength="200"]');
    const pagesInput = dialog.querySelector<HTMLTextAreaElement>('textarea[maxlength="41000"]');
    const notesInput = dialog.querySelector<HTMLTextAreaElement>('textarea[maxlength="2000"]');
    const submitBtn = dialog.querySelector<HTMLButtonElement>("form button:not([type='button'])");
    const errText = normalizeText(dialog.querySelector('p.error[role="alert"]')?.textContent ?? "");
    return {
      mode: "dialog" as const,
      proofId,
      rowCount: 0,
      rows: [] as Array<{ id: string; title: string }>,
      dialogTitle: titleInput?.value ?? "",
      dialogPages: pagesInput?.value ?? "",
      dialogNotes: notesInput?.value ?? "",
      dialogSubmitDisabled: Boolean(submitBtn?.disabled),
      dialogError: errText,
      detailHeading: "",
      detailStatus: "",
      resolvedDisabled: false,
      commentCount: 0,
      composerText: "",
    };
  }

  if (pathname === "/proofs") {
    const rows = Array.from(doc.querySelectorAll<HTMLTableRowElement>("tr.report-row")).map((row) => {
      const link = row.querySelector<HTMLAnchorElement>("a.report-link");
      return {
        id: parseProofId(link?.getAttribute("href") ?? "") ?? "",
        title: normalizeText(link?.textContent ?? ""),
      };
    });
    return {
      mode: "list" as const,
      proofId: null,
      rowCount: rows.length,
      rows,
      dialogTitle: "",
      dialogPages: "",
      dialogNotes: "",
      dialogSubmitDisabled: true,
      dialogError: "",
      detailHeading: "",
      detailStatus: "",
      resolvedDisabled: false,
      commentCount: 0,
      composerText: "",
    };
  }

  if (proofId) {
    const heading = normalizeText(doc.querySelector("header.detail-header h1")?.textContent ?? "");
    const statusSelect = doc.querySelector<HTMLSelectElement>(".detail-sidebar select");
    const resolvedOpt = statusSelect?.querySelector<HTMLOptionElement>('option[value="resolved"]');
    const comments = Array.from(doc.querySelectorAll<HTMLElement>("article.message")).filter(
      (m) => !m.querySelector(".activity-icon"),
    );
    const composer = Array.from(doc.querySelectorAll<HTMLFormElement>("form.comment-composer")).find(
      (f) => !f.closest("article.message"),
    );
    return {
      mode: "detail" as const,
      proofId,
      rowCount: 0,
      rows: [] as Array<{ id: string; title: string }>,
      dialogTitle: "",
      dialogPages: "",
      dialogNotes: "",
      dialogSubmitDisabled: true,
      dialogError: "",
      detailHeading: heading,
      detailStatus: statusSelect?.value ?? "",
      resolvedDisabled: Boolean(resolvedOpt?.disabled),
      commentCount: comments.length,
      composerText: composer?.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "",
    };
  }

  return {
    mode: "other" as const,
    proofId: null,
    rowCount: 0,
    rows: [] as Array<{ id: string; title: string }>,
    dialogTitle: "",
    dialogPages: "",
    dialogNotes: "",
    dialogSubmitDisabled: true,
    dialogError: "",
    detailHeading: "",
    detailStatus: "",
    resolvedDisabled: false,
    commentCount: 0,
    composerText: "",
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  const dialog = findOpenDialog(doc, "New proof");
  if (dialog) return { allReachable: isHorizontallyWithinViewport(dialog, win) };
  const h1 = doc.querySelector("main h1, header.detail-header h1");
  return { allReachable: !h1 || isHorizontallyWithinViewport(h1, win) };
});

const proofControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const pathname = state.window.location.pathname;
  const dialog = findOpenDialog(doc, "New proof");

  const newProofBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => !b.closest("dialog") && b.textContent?.trim() === "New proof",
  );
  const dialogSubmit = dialog?.querySelector<HTMLButtonElement>("form button:not([type='button'])") ?? null;
  const dialogClose = dialog?.querySelector<HTMLButtonElement>("button.close") ?? null;

  const rowLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>("tr.report-row a.report-link"))
    .slice(0, 5)
    .map((a) => toClickTarget(a, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const proofsNav = doc.querySelector<HTMLAnchorElement>('.primary-nav a[href="/proofs"]');
  const statusSelect = doc.querySelector<HTMLSelectElement>(".detail-sidebar select");
  const enabledStatuses = Array.from(statusSelect?.options ?? [])
    .filter((opt) => !opt.disabled)
    .map((opt) => opt.value);

  const mainComposer = Array.from(doc.querySelectorAll<HTMLFormElement>("form.comment-composer")).find(
    (f) => !f.closest("article.message"),
  );
  const commentSubmit = mainComposer
    ? Array.from(mainComposer.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent?.trim() === "Comment" || b.classList.contains("primary"),
      ) ?? null
    : null;

  const filterSelect = doc.querySelector<HTMLSelectElement>('.proof-filters select[aria-label="Filter by status"]');
  const filterOptions = Array.from(filterSelect?.options ?? []).map((o) => o.value);
  const resetFilterBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>(".proof-filters button")).find(
    (b) => b.textContent?.trim() === "Reset",
  );

  return {
    pathname,
    hydrated:
      pathname === "/proofs"
        ? Boolean(doc.querySelector(".proof-filters button.fn-select"))
        : parseProofId(pathname) !== null
          ? Boolean(doc.querySelector(".detail-sidebar button.fn-select"))
          : true,
    newProofButton: toClickTarget(newProofBtn ?? null, doc, win),
    dialogSubmit: toClickTarget(dialogSubmit, doc, win),
    dialogClose: toClickTarget(dialogClose, doc, win),
    rowLinks,
    proofsNav: toClickTarget(proofsNav, doc, win),
    enabledStatuses,
    commentSubmit: toClickTarget(commentSubmit, doc, win),
    filterOptions,
    resetFilterButton: toClickTarget(resetFilterBtn ?? null, doc, win),
  };
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setProofControl");
const pace = registerPaceAction("proofPace", 400);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * PR01: Submitting a valid "New proof" form closes the dialog and opens the
 * new /proofs/:id detail page displaying the submitted title within 5 seconds.
 */
export const pr01_creatingProofOpensDetail = always(() => {
  const before = proofState.current;
  if (
    before.mode !== "dialog" ||
    before.dialogSubmitDisabled ||
    !before.dialogTitle.trim() ||
    before.dialogPages.includes("ftp://")
  ) {
    return true;
  }
  const expectedTitle = before.dialogTitle.trim();

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Create proof") return true;
    return eventually(() => {
      const after = proofState.current;
      return after.mode === "detail" && after.detailHeading === expectedTitle;
    }).within(5, "seconds");
  });
});

/**
 * PR02: Submitting an invalid URL (e.g. ftp://) in "New proof" keeps the
 * dialog open and renders a visible error alert within 4 seconds.
 */
export const pr02_invalidProofUrlRejected = always(() => {
  const before = proofState.current;
  if (
    before.mode !== "dialog" ||
    before.dialogSubmitDisabled ||
    !before.dialogPages.includes("ftp://")
  ) {
    return true;
  }

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Create proof") return true;
    return eventually(() => {
      const after = proofState.current;
      return after.mode === "dialog" && after.dialogError.length > 0;
    }).within(4, "seconds");
  });
});

/**
 * PR03: Clicking a proof row on /proofs navigates to that exact /proofs/:id
 * with matching heading within 4 seconds.
 */
export const pr03_openingProofRowDisplaysMatchingTitle = always(() => {
  const before = proofState.current;
  if (before.mode !== "list" || before.rows.length === 0) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.tag !== "a" || !last.href) return true;
    const expectedId = parseProofId(last.href);
    if (!expectedId) return true;
    const row = before.rows.find((r) => r.id === expectedId);
    if (!row) return true;
    return eventually(() => {
      const cur = lastActionSummary.current;
      // Short-circuit if a subsequent click/filter superseded this navigation.
      if (
        (cur.kind === "Click" && cur.tag === "a" && cur.href !== last.href) ||
        cur.kind === "Reload" ||
        cur.kind === "Custom"
      ) {
        return true;
      }
      const after = proofState.current;
      return after.mode === "detail" && after.proofId === expectedId && after.detailHeading === row.title;
    }).within(4, "seconds");
  });
});

/**
 * PR04: Posting a non-blank comment on /proofs/:id increments commentCount by
 * +1 and clears the composer within 5 seconds.
 */
export const pr04_proofCommentAddsMessage = always(() => {
  const before = proofState.current;
  if (before.mode !== "detail" || !before.composerText.trim()) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Comment") return true;
    return eventually(() => {
      const after = proofState.current;
      return (
        after.mode === "detail" &&
        after.commentCount === before.commentCount + 1 &&
        after.composerText === ""
      );
    }).within(5, "seconds");
  });
});

/**
 * PR05: Reloading /proofs/:id preserves the proof heading, status, and comment
 * count within 5 seconds.
 */
export const pr05_proofDetailSurvivesReload = always(() => {
  const before = proofState.current;
  if (before.mode !== "detail" || !before.detailHeading) return true;

  return next(() => {
    if (lastActionSummary.current.kind !== "Reload") return true;
    return eventually(() => {
      const after = proofState.current;
      return (
        after.mode === "detail" &&
        after.proofId === before.proofId &&
        after.detailHeading === before.detailHeading &&
        after.detailStatus === before.detailStatus &&
        after.commentCount === before.commentCount
      );
    }).within(5, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const waitForHydration = actions(() => {
  return proofControls.current.hydrated ? [] : ["Wait"];
});

const openNewProofAction = actions(() => {
  const st = proofState.current;
  const ctrl = proofControls.current;
  // Cap at 5 total proofs so we stay well under the 30/hr rate limit.
  if (st.mode !== "list" || !ctrl.hydrated || st.rowCount >= 5 || !ctrl.newProofButton) return [];
  return [{ Click: ctrl.newProofButton }];
});

const editNewProofDialogActions = actions(() => {
  const st = proofState.current;
  const ctrl = proofControls.current;
  if (st.mode !== "dialog") return [];
  const list: ActionTemplate[] = [];
  if (!st.dialogTitle) {
    list.push(setControlValue('dialog[aria-label="New proof"] input[maxlength="200"]', "Checkout Launch Proof"));
    list.push(setControlValue('dialog[aria-label="New proof"] input[maxlength="200"]', "Landing Page Review"));
  }
  if (!st.dialogPages) {
    list.push(setControlValue('dialog[aria-label="New proof"] textarea[maxlength="41000"]', "https://storefront.example.test/landing"));
    list.push(setControlValue('dialog[aria-label="New proof"] textarea[maxlength="41000"]', "ftp://bad.example.test/page"));
  }
  if (st.dialogError && st.dialogPages.includes("ftp://")) {
    list.push(setControlValue('dialog[aria-label="New proof"] textarea[maxlength="41000"]', "https://storefront.example.test/recovered"));
  }
  if (!st.dialogSubmitDisabled && ctrl.dialogSubmit) {
    list.push({ Click: ctrl.dialogSubmit });
  }
  if (ctrl.dialogClose) list.push({ Click: ctrl.dialogClose });
  return list;
});

const listActions = actions(() => {
  const st = proofState.current;
  const ctrl = proofControls.current;
  if (st.mode !== "list" || !ctrl.hydrated) return [];
  const list: ActionTemplate[] = [];
  for (const link of ctrl.rowLinks) list.push({ Click: link });
  for (const val of ctrl.filterOptions) {
    list.push(setControlValue('.proof-filters select[aria-label="Filter by status"]', val));
  }
  if (ctrl.resetFilterButton) list.push({ Click: ctrl.resetFilterButton });
  return list;
});

const detailActions = actions(() => {
  const st = proofState.current;
  const ctrl = proofControls.current;
  if (st.mode !== "detail" || !ctrl.hydrated) return [];
  const list: ActionTemplate[] = [];
  for (const status of ctrl.enabledStatuses) {
    if (status !== st.detailStatus) {
      list.push(setControlValue(".detail-sidebar select", status));
    }
  }
  if (!st.composerText.trim()) {
    list.push(
      setControlValue(
        "form.comment-composer textarea",
        "Reviewed layout and spacing across target viewports.",
      ),
    );
  } else if (ctrl.commentSubmit) {
    list.push({ Click: ctrl.commentSubmit });
  }
  if (ctrl.proofsNav) list.push({ Click: ctrl.proofsNav });
  return list;
});

const reloadAction = actions(() => {
  const st = proofState.current;
  if (st.mode !== "detail" || lastActionSummary.current.kind === "Reload") return [];
  return ["Reload"];
});

const paceAction = actions(() => (lastActionSummary.current.name === "proofPace" ? [] : [pace()]));
const targetViewportActions = createTargetViewportActions(viewportSize);

export const proofsActions = weighted([
  [100, waitForHydration],
  [45, paceAction],
  [22, openNewProofAction],
  [55, editNewProofDialogActions],
  [24, listActions],
  [35, detailActions],
  [10, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
