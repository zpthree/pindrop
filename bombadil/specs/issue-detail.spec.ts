/**
 * Bombadil property-based specification: Phase 1 — Issue Detail, Editing,
 * Approvals, Comments, Reactions & Interactive Markdown Task Lists
 * Route: /issues/:id
 *
 * Exercises status updates, due date updates/clearing, assignee & required
 * approver management, resolve-blocking while approvals are pending, self
 * approval/revocation, posting/previewing/replying/editing/deleting comments,
 * toggling comment reactions, toggling interactive Markdown task checkboxes,
 * reload persistence, and responsive layouts.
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

// ---------------------------------------------------------------------------
// Extractors
// ---------------------------------------------------------------------------

const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
// Allow expected 409 conflict when resolving races with toggling required approvers.
const apiTelemetry = createApiTelemetryExtractor(
  (pathname, _search, status) => status === 409 && /^\/api\/reports\/[a-f0-9]{24}$/.test(pathname),
);

const detailState = extract((state) => {
  const doc = state.document;
  const article = doc.querySelector("#feedback-detail");
  if (!article) return null;

  const heading = normalizeText(article.querySelector("header.detail-header h1")?.textContent ?? "");
  const statusSelect = article.querySelector<HTMLSelectElement>(".detail-sidebar select");
  const resolvedOption = statusSelect?.querySelector<HTMLOptionElement>('option[value="resolved"]');
  const dueDateInput = article.querySelector<HTMLInputElement>('.detail-sidebar input[type="date"]');
  const approvalBox = article.querySelector(".approval-box");
  const approvalProgress = normalizeText(
    approvalBox?.querySelector(".approval-progress")?.textContent ?? "",
  );
  let approvedCount = 0;
  let requiredCount = 0;
  const progMatch = /^(\d+)\/(\d+)$/.exec(approvalProgress);
  if (progMatch) {
    approvedCount = Number(progMatch[1]);
    requiredCount = Number(progMatch[2]);
  }
  const approvalTitle = normalizeText(
    approvalBox?.querySelector(".approval-box-title")?.textContent ?? "",
  );

  const descCheckboxes = Array.from(
    article.querySelectorAll<HTMLInputElement>(
      '.description input[type="checkbox"][data-task-index]',
    ),
  ).map((cb) => ({
    index: Number(cb.dataset.taskIndex ?? -1),
    checked: cb.checked,
    disabled: cb.disabled,
  }));

  const comments = Array.from(article.querySelectorAll<HTMLElement>("article.message"))
    .filter((el) => !el.querySelector(".activity-icon"))
    .map((el) => {
      const reactionBtn = el.querySelector<HTMLButtonElement>(".reaction-btn");
      const reactionCountText = reactionBtn?.querySelector(".reaction-count")?.textContent?.trim() ?? "0";
      return {
        id: el.id,
        mine: el.classList.contains("mine"),
        text: normalizeText(el.querySelector(".comment-markdown")?.textContent ?? ""),
        edited: Boolean(el.querySelector(".message-heading small")?.textContent?.includes("edited")),
        reactionActive: reactionBtn?.getAttribute("aria-pressed") === "true",
        reactionCount: Number(reactionCountText) || 0,
      };
    });

  const composerForm = article.querySelector<HTMLFormElement>("#conversation > form.comment-composer, #conversation > .composer-wrap form.comment-composer, form.comment-composer:last-of-type");
  const composerTextarea = composerForm?.querySelector<HTMLTextAreaElement>("textarea");
  const composerPreview = Boolean(composerForm?.querySelector(".preview"));
  const composerBusy = Boolean(composerTextarea?.disabled);

  const confirmDialog = doc.querySelector<HTMLDialogElement>('dialog[aria-labelledby="confirmation-title"]');
  const confirmOpen = Boolean(confirmDialog && confirmDialog.open);

  const editTextarea = article.querySelector<HTMLTextAreaElement>(
    'article.message form.comment-composer textarea',
  );

  return {
    heading,
    status: statusSelect?.value ?? "",
    statusBusy: Boolean(statusSelect?.disabled),
    resolvedOptionDisabled: Boolean(resolvedOption?.disabled),
    dueDate: dueDateInput?.value ?? "",
    approvedCount,
    requiredCount,
    pendingApprovals: Math.max(0, requiredCount - approvedCount),
    approvalTitle,
    assigneeCount: article.querySelectorAll(".assignee-chip").length,
    descCheckboxes,
    commentCount: comments.length,
    comments,
    composerText: composerTextarea?.value ?? "",
    composerPreview,
    composerBusy,
    editingComment: Boolean(editTextarea),
    editDraft: editTextarea?.value ?? "",
    confirmOpen,
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const article = state.document.querySelector("#feedback-detail");
  if (!article) return { allReachable: true };
  const heading = article.querySelector("header.detail-header h1");
  const statusSelect = article.querySelector(".detail-sidebar select");
  return {
    allReachable:
      isHorizontallyWithinViewport(heading, win) && isHorizontallyWithinViewport(statusSelect, win),
  };
});

const detailControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const article = doc.querySelector("#feedback-detail");
  if (!article) return null;

  const confirmDialog = doc.querySelector<HTMLDialogElement>('dialog[aria-labelledby="confirmation-title"]');
  if (confirmDialog && confirmDialog.open) {
    const cancelBtn = Array.from(confirmDialog.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Cancel",
    );
    const confirmBtn = Array.from(confirmDialog.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() !== "Cancel",
    );
    return {
      confirmOpen: true,
      hydrated: true,
      confirmCancel: toClickTarget(cancelBtn ?? null, doc, win),
      confirmAccept: toClickTarget(confirmBtn ?? null, doc, win),
      enabledStatuses: [] as string[],
      approvalToggleButtons: [] as ClickTarget[],
      approveOrRevokeButton: null as ClickTarget | null,
      descTaskCheckboxes: [] as ClickTarget[],
      reactionButtons: [] as ClickTarget[],
      editButtons: [] as ClickTarget[],
      deleteButtons: [] as ClickTarget[],
      composerSubmit: null as ClickTarget | null,
      composerWriteBtn: null as ClickTarget | null,
      composerPreviewBtn: null as ClickTarget | null,
      editSaveBtn: null as ClickTarget | null,
      editCancelBtn: null as ClickTarget | null,
    };
  }

  const statusSelect = article.querySelector<HTMLSelectElement>(".detail-sidebar select");
  const enabledStatuses = Array.from(statusSelect?.options ?? [])
    .filter((opt) => !opt.disabled)
    .map((opt) => opt.value);

  const approvalToggleButtons = Array.from(
    article.querySelectorAll<HTMLButtonElement>(".assignee-approval-toggle"),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const approveOrRevokeEl = article.querySelector<HTMLButtonElement>(".approval-box button.approval-btn");

  const descTaskCheckboxes = Array.from(
    article.querySelectorAll<HTMLInputElement>(
      '.description input[type="checkbox"][data-task-index]',
    ),
  )
    .map((cb) => toClickTarget(cb, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const reactionButtons = Array.from(
    article.querySelectorAll<HTMLButtonElement>("article.message .reaction-btn"),
  )
    .slice(0, 4)
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const editButtons = Array.from(
    article.querySelectorAll<HTMLButtonElement>("article.message.mine button.edit"),
  )
    .slice(0, 3)
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  // Only allow deleting comments when > 2 comments exist so seeded comments stay available.
  const allMineDeletes = Array.from(
    article.querySelectorAll<HTMLButtonElement>("article.message.mine button.delete"),
  );
  const deleteButtons =
    allMineDeletes.length > 1
      ? allMineDeletes
          .slice(-2)
          .map((b) => toClickTarget(b, doc, win))
          .filter((t): t is ClickTarget => t !== null)
      : [];

  const mainComposer = article.querySelector<HTMLFormElement>(
    "#conversation > form.comment-composer, #conversation > div > form.comment-composer",
  ) ?? Array.from(article.querySelectorAll<HTMLFormElement>("form.comment-composer")).find(
    (f) => !f.closest("article.message"),
  ) ?? null;

  const composerSubmitEl = mainComposer
    ? Array.from(mainComposer.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent?.trim() === "Comment" || b.classList.contains("primary"),
      ) ?? null
    : null;
  const composerWriteEl = mainComposer
    ? Array.from(mainComposer.querySelectorAll<HTMLButtonElement>(".editor-bar button")).find(
        (b) => b.textContent?.trim() === "Write",
      ) ?? null
    : null;
  const composerPreviewEl = mainComposer
    ? Array.from(mainComposer.querySelectorAll<HTMLButtonElement>(".editor-bar button")).find(
        (b) => b.textContent?.trim() === "Preview",
      ) ?? null
    : null;

  const editForm = article.querySelector<HTMLFormElement>("article.message form.comment-composer");
  const editSaveEl = editForm
    ? Array.from(editForm.querySelectorAll<HTMLButtonElement>(".actions button")).find(
        (b) => b.textContent?.trim() !== "Cancel",
      ) ?? null
    : null;
  const editCancelEl = editForm
    ? Array.from(editForm.querySelectorAll<HTMLButtonElement>(".actions button")).find(
        (b) => b.textContent?.trim() === "Cancel",
      ) ?? null
    : null;

  return {
    confirmOpen: false,
    hydrated: Boolean(article.querySelector(".detail-sidebar button.fn-select")),
    confirmCancel: null as ClickTarget | null,
    confirmAccept: null as ClickTarget | null,
    enabledStatuses,
    approvalToggleButtons,
    approveOrRevokeButton: toClickTarget(approveOrRevokeEl, doc, win),
    descTaskCheckboxes,
    reactionButtons,
    editButtons,
    deleteButtons,
    composerSubmit: toClickTarget(composerSubmitEl, doc, win),
    composerWriteBtn: toClickTarget(composerWriteEl, doc, win),
    composerPreviewBtn: toClickTarget(composerPreviewEl, doc, win),
    editSaveBtn: toClickTarget(editSaveEl, doc, win),
    editCancelBtn: toClickTarget(editCancelEl, doc, win),
  };
}).setStateKeyBehavior("excluded");

// ---------------------------------------------------------------------------
// Custom actions
// ---------------------------------------------------------------------------

const setControlValue = registerSetControlValueAction("setIssueDetailControl");
const pace = registerPaceAction("issueDetailPace", 350);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * E03 (Approvals): Whenever pending required approvals > 0 and the issue is
 * not already resolved, the "resolved" status option MUST be disabled.
 */
export const e03_pendingApprovalsBlockResolve = always(() => {
  const st = detailState.current;
  if (!st) return true;
  if (st.pendingApprovals > 0 && st.status !== "resolved") {
    return st.resolvedOptionDisabled;
  }
  return true;
});

/**
 * E04 (Approvals): Clicking "Approve changes" increases approvedCount by +1;
 * clicking "Revoke approval" decreases approvedCount by -1 within 4 seconds.
 */
export const e04_approvalToggleUpdatesProgress = always(() => {
  const before = detailState.current;
  if (!before || before.statusBusy || before.requiredCount === 0) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Approve changes") {
      return eventually(() => {
        const after = detailState.current;
        return after !== null && after.approvedCount === before.approvedCount + 1;
      }).within(4, "seconds");
    }
    if (last.name === "Revoke approval") {
      return eventually(() => {
        const after = detailState.current;
        return after !== null && after.approvedCount === before.approvedCount - 1;
      }).within(4, "seconds");
    }
    return true;
  });
});

/**
 * E05 (Comments): Submitting a non-blank comment increments commentCount by +1
 * and clears the composer draft within 5 seconds.
 */
export const e05_postingCommentAddsMessage = always(() => {
  const before = detailState.current;
  if (!before || before.composerBusy || !before.composerText.trim() || before.editingComment) {
    return true;
  }

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Comment") return true;
    return eventually(() => {
      const after = detailState.current;
      return (
        after !== null &&
        after.commentCount === before.commentCount + 1 &&
        after.composerText === ""
      );
    }).within(5, "seconds");
  });
});

/**
 * E06 (Preview): Toggling Preview then Write preserves the composer draft text.
 */
export const e06_commentPreviewPreservesDraft = always(() => {
  const before = detailState.current;
  if (!before || !before.composerText) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || (last.name !== "Preview" && last.name !== "Write")) return true;
    const after = detailState.current;
    return after !== null && after.composerText === before.composerText;
  });
});

/**
 * E07 (Reactions): Toggling a comment reaction updates the total reaction
 * count across visible comments within 4 seconds.
 */
export const e07_reactionToggleUpdatesCount = always(() => {
  const before = detailState.current;
  if (!before || before.comments.length === 0) return true;
  const beforeTotal = before.comments.reduce((acc, c) => acc + c.reactionCount, 0);

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Thumbs up") return true;
    return eventually(() => {
      const after = detailState.current;
      if (!after) return false;
      const afterTotal = after.comments.reduce((acc, c) => acc + c.reactionCount, 0);
      return Math.abs(afterTotal - beforeTotal) === 1;
    }).within(4, "seconds");
  });
});

/**
 * E09 (Delete confirmation): Confirming "Delete comment" decrements
 * commentCount by 1; clicking "Cancel" leaves commentCount unchanged.
 */
export const e09_deleteCommentConfirmationRespectsChoice = always(() => {
  const before = detailState.current;
  if (!before || !before.confirmOpen) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Delete comment") {
      return eventually(() => {
        const after = detailState.current;
        return after !== null && !after.confirmOpen && after.commentCount === before.commentCount - 1;
      }).within(4, "seconds");
    }
    if (last.name === "Cancel") {
      return eventually(() => {
        const after = detailState.current;
        return after !== null && !after.confirmOpen && after.commentCount === before.commentCount;
      }).within(2, "seconds");
    }
    return true;
  });
});

/**
 * E10 (Interactive Markdown task lists): Clicking a description task checkbox
 * flips the checked state of at least one description checkbox within 4s.
 */
export const e10_descriptionTaskCheckboxFlips = always(() => {
  const before = detailState.current;
  if (!before || before.descCheckboxes.length === 0) return true;
  const beforeChecked = before.descCheckboxes.map((c) => c.checked).join(",");

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.tag !== "input") return true;
    return eventually(() => {
      const after = detailState.current;
      if (!after) return false;
      const afterChecked = after.descCheckboxes.map((c) => c.checked).join(",");
      return afterChecked !== beforeChecked;
    }).within(4, "seconds");
  });
});

/**
 * E11 (Reload persistence): Reloading /issues/:id preserves status, due date,
 * approval counts, description task states, and comment count within 5s.
 */
export const e11_reloadPreservesIssueDetail = always(() => {
  const before = detailState.current;
  if (!before || before.statusBusy || before.composerBusy || before.confirmOpen) return true;
  const beforeTasks = before.descCheckboxes.map((c) => c.checked).join(",");

  return next(() => {
    if (lastActionSummary.current.kind !== "Reload") return true;
    return eventually(() => {
      const after = detailState.current;
      if (!after) return false;
      return (
        after.heading === before.heading &&
        after.status === before.status &&
        after.dueDate === before.dueDate &&
        after.requiredCount === before.requiredCount &&
        after.approvedCount === before.approvedCount &&
        after.commentCount === before.commentCount &&
        after.descCheckboxes.map((c) => c.checked).join(",") === beforeTasks
      );
    }).within(5, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Action generators
// ---------------------------------------------------------------------------

const waitForHydration = actions(() => {
  const ctrl = detailControls.current;
  if (ctrl && !ctrl.hydrated) return ["Wait"];
  return [];
});

const confirmDialogActions = actions(() => {
  const ctrl = detailControls.current;
  if (!ctrl || !ctrl.hydrated || !ctrl.confirmOpen) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.confirmAccept) list.push({ Click: ctrl.confirmAccept });
  if (ctrl.confirmCancel) list.push({ Click: ctrl.confirmCancel });
  return list;
});

const statusChangeActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen || st.statusBusy) return [];
  return ctrl.enabledStatuses
    .filter((val) => val !== st.status)
    .map((val) => setControlValue(".detail-sidebar select", val));
});

const dueDateActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen || st.statusBusy) return [];
  const candidates = ["", "2026-09-15", "2028-02-29", "2030-05-01"];
  return candidates
    .filter((d) => d !== st.dueDate)
    .map((d) => setControlValue('.detail-sidebar input[type="date"]', d));
});

const approvalActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen || st.statusBusy) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.approveOrRevokeButton) list.push({ Click: ctrl.approveOrRevokeButton });
  for (const btn of ctrl.approvalToggleButtons) {
    list.push({ Click: btn });
  }
  return list;
});

const taskCheckboxActions = actions(() => {
  const ctrl = detailControls.current;
  if (!ctrl || !ctrl.hydrated || ctrl.confirmOpen) return [];
  return ctrl.descTaskCheckboxes.map((t): ActionTemplate => ({ Click: t }));
});

const commentDraftActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen || st.composerBusy || st.composerPreview || st.editingComment) {
    return [];
  }
  if (st.composerText.trim().length > 0) return [];
  const samples = [
    "Verified spacing on mobile viewport.",
    "Checked alignment with **updated** `tokens`.",
    "- [ ] Re-test after CSS tweak\n- [x] Verified desktop",
  ];
  return samples.map((body) =>
    setControlValue("#conversation form.comment-composer:last-of-type textarea", body),
  );
});

const commentSubmitAndPreviewActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen || st.composerBusy || st.editingComment) return [];
  const list: ActionTemplate[] = [];
  if (st.composerText.trim().length > 0 && ctrl.composerSubmit) {
    list.push({ Click: ctrl.composerSubmit });
  }
  if (!st.composerPreview && ctrl.composerPreviewBtn) {
    list.push({ Click: ctrl.composerPreviewBtn });
  }
  if (st.composerPreview && ctrl.composerWriteBtn) {
    list.push({ Click: ctrl.composerWriteBtn });
  }
  return list;
});

const reactionActions = actions(() => {
  const ctrl = detailControls.current;
  if (!ctrl || !ctrl.hydrated || ctrl.confirmOpen) return [];
  return ctrl.reactionButtons.map((t): ActionTemplate => ({ Click: t }));
});

const editAndDeleteCommentActions = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || ctrl.confirmOpen) return [];
  const list: ActionTemplate[] = [];
  if (st.editingComment) {
    if (st.editDraft && !st.editDraft.includes("(edited)")) {
      list.push(
        setControlValue(
          "article.message form.comment-composer textarea",
          st.editDraft + " (edited)",
        ),
      );
    }
    if (ctrl.editSaveBtn) list.push({ Click: ctrl.editSaveBtn });
    if (ctrl.editCancelBtn) list.push({ Click: ctrl.editCancelBtn });
    return list;
  }
  for (const btn of ctrl.editButtons) list.push({ Click: btn });
  for (const btn of ctrl.deleteButtons) list.push({ Click: btn });
  return list;
});

const reloadAction = actions(() => {
  const ctrl = detailControls.current;
  const st = detailState.current;
  if (!ctrl || !ctrl.hydrated || !st || st.confirmOpen || st.statusBusy || st.composerBusy) return [];
  if (lastActionSummary.current.kind === "Reload") return [];
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "issueDetailPace" ? [] : [pace()],
);

const targetViewportActions = createTargetViewportActions(viewportSize);

export const issueDetailActions = weighted([
  [100, waitForHydration],
  [80, confirmDialogActions],
  [50, paceAction],
  [16, statusChangeActions],
  [12, dueDateActions],
  [18, approvalActions],
  [16, taskCheckboxActions],
  [26, commentDraftActions],
  [28, commentSubmitAndPreviewActions],
  [14, reactionActions],
  [12, editAndDeleteCommentActions],
  [8, reloadAction],
  [8, targetViewportActions],
  [4, viewports],
  [6, scroll],
]);
