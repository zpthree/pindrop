/**
 * Bombadil property-based specification: Phase 3 — External Review Guides &
 * Guest Reviewer Experience
 * Routes: /join/:token <-> /files/:id?review=:token (runs unauthenticated)
 *
 * Exercises the unauthenticated guest review guide landing page, verifying no
 * internal workspace navigation leaks, opening an uploaded review file from
 * the guide, toggling separate-issue vs proof-comment options, submitting
 * valid and HTML5-invalid guest feedback, zooming & theme switching, reload
 * behavior, and responsive viewports.
 */

import { always, eventually, next } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  weighted,
  type ActionTemplate,
} from "@antithesishq/bombadil/browser";
import { back, scroll, viewports } from "@antithesishq/bombadil/browser/defaults/actions";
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
  registerNavigateAction,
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

const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
const apiTelemetry = createApiTelemetryExtractor();

const guestState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const onGuide = pathname.startsWith("/join/");
  const onReviewFile = pathname.startsWith("/files/");

  // Privacy invariant: unauthenticated guests must NEVER see the workspace primary nav.
  const hasWorkspaceNav = Boolean(doc.querySelector(".primary-nav"));

  const reviewForm = doc.querySelector<HTMLFormElement>("form.review-form");
  const titleInput = reviewForm?.querySelector<HTMLInputElement>('input[name="title"]');
  const descInput = reviewForm?.querySelector<HTMLTextAreaElement>('textarea[name="description"]');
  const emailInput = reviewForm?.querySelector<HTMLInputElement>('input[name="email"]');
  const separateCb = reviewForm?.querySelector<HTMLInputElement>('input[name="separateIssue"]');
  const submitBtn = reviewForm?.querySelector<HTMLButtonElement>('button[type="submit"]');
  const notice = normalizeText(
    doc.querySelector('#viewer-feedback-sidebar p.notice[role="status"]')?.textContent ?? "",
  );
  const errorText = normalizeText(
    doc.querySelector('#viewer-feedback-sidebar p.error[role="alert"]')?.textContent ?? "",
  );

  return {
    pathname,
    onGuide,
    onReviewFile,
    hasWorkspaceNav,
    guideHeading: normalizeText(doc.querySelector("main h1")?.textContent ?? ""),
    guideItemCount: doc.querySelectorAll("main section ol li a").length,
    hasReviewForm: Boolean(reviewForm),
    formValid: reviewForm ? reviewForm.checkValidity() : false,
    busy: Boolean(submitBtn?.disabled),
    submitLabel: normalizeText(submitBtn?.textContent ?? ""),
    title: titleInput?.value ?? "",
    description: descInput?.value ?? "",
    email: emailInput?.value ?? "",
    separateIssue: Boolean(separateCb?.checked),
    notice,
    errorText,
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  const anchor = doc.querySelector("main h1, form.review-form button[type='submit']");
  return { allReachable: !anchor || isHorizontallyWithinViewport(anchor, win) };
});

const guestControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  // PageLink renders target="_blank"; read the href so Bombadil opens the file
  // review route in the active tracked tab via navigateTo(href).
  const fileHrefs = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>('main section ol li a[href^="/files/"]'),
  )
    .map((a) => a.getAttribute("href") ?? "")
    .filter(Boolean);

  const reviewForm = doc.querySelector<HTMLFormElement>("form.review-form");
  const submitBtn = reviewForm?.querySelector<HTMLButtonElement>('button[type="submit"]') ?? null;
  const separateCb = reviewForm?.querySelector<HTMLInputElement>('input[name="separateIssue"]') ?? null;
  const reqChangesCb =
    reviewForm?.querySelector<HTMLInputElement>('input[name="requireChanges"]') ?? null;
  const zoomIn = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label="Zoom in"]');
  const zoomOut = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label="Zoom out"]');

  return {
    fileHrefs,
    submitButton: toClickTarget(submitBtn, doc, win),
    separateCheckbox: toClickTarget(separateCb, doc, win),
    requireChangesCheckbox: toClickTarget(reqChangesCb, doc, win),
    zoomIn: toClickTarget(zoomIn, doc, win),
    zoomOut: toClickTarget(zoomOut, doc, win),
  };
}).setStateKeyBehavior("excluded");

// Cap guest submissions per run so we stay well within guest rate limits.
const submittedCount = extract((state) => {
  const entries = state.window.performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  return entries.filter(
    (e) =>
      (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") &&
      e.name.includes("/files/"),
  ).length;
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setGuestReviewControl");
const navigateTo = registerNavigateAction("navigateGuestReviewFile");
const pace = registerPaceAction("guestReviewPace", 450);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * RG01 (Privacy): Unauthenticated review-guide guests NEVER see the internal
 * workspace navigation bar (.primary-nav).
 */
export const rg01_guestNeverSeesWorkspaceNav = always(() => !guestState.current.hasWorkspaceNav);

/**
 * RG02: The review guide landing page renders the project heading and at least
 * one reviewable file link.
 */
export const rg02_guideListsReviewableItems = always(() => {
  const st = guestState.current;
  if (!st.onGuide || !st.guideHeading) return true;
  return st.guideHeading.includes("Help improve") && st.guideItemCount >= 1;
});

/**
 * RG03: Opening an uploaded file link from the review guide opens the guest
 * file viewer with the review submission form within 4 seconds.
 */
export const rg03_openingGuideFileOpensReviewViewer = always(() => {
  const before = guestState.current;
  if (!before.onGuide) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Custom" || last.name !== "navigateGuestReviewFile") return true;
    return eventually(
      () => guestState.current.onReviewFile && guestState.current.hasReviewForm,
    ).within(4, "seconds");
  });
});

/**
 * RG04: Toggling "Add as a separate issue" switches the submit button label
 * cleanly between "Add comment" (proof comment mode) and "Submit issue"
 * (separate issue mode).
 */
export const rg04_separateToggleUpdatesSubmitMode = always(() => {
  const st = guestState.current;
  if (!st.onReviewFile || !st.hasReviewForm || st.busy) return true;
  if (st.separateIssue) {
    return st.submitLabel === "Submit issue";
  }
  return st.submitLabel === "Add comment" || st.submitLabel === "Submit issue";
});

/**
 * RG05: Submitting a valid guest feedback form shows a confirmation notice
 * and clears the summary & details fields within 5 seconds.
 */
export const rg05_validGuestSubmissionShowsConfirmation = always(() => {
  const before = guestState.current;
  if (!before.onReviewFile || !before.hasReviewForm || before.busy || !before.formValid) {
    return true;
  }

  return next(() => {
    const last = lastActionSummary.current;
    if (
      last.kind !== "Click" ||
      (last.name !== "Add comment" && last.name !== "Submit issue")
    ) {
      return true;
    }
    return eventually(() => {
      const after = guestState.current;
      return (
        after.onReviewFile &&
        !after.busy &&
        after.notice.length > 0 &&
        after.title === "" &&
        after.description === ""
      );
    }).within(5, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const openFileFromGuide = actions(() => {
  if (!guestState.current.onGuide) return [];
  return guestControls.current.fileHrefs.map((href) => navigateTo(href));
});

const fillGuestFormActions = actions(() => {
  const st = guestState.current;
  if (!st.onReviewFile || !st.hasReviewForm || st.busy) return [];
  const list: ActionTemplate[] = [];
  if (!st.title) {
    list.push(setControlValue('form.review-form input[name="title"]', "Logo padding looks uneven"));
    list.push(setControlValue('form.review-form input[name="title"]', "Approve updated hero spacing"));
  }
  if (!st.description) {
    list.push(
      setControlValue(
        'form.review-form textarea[name="description"]',
        "Checked on narrow and desktop widths; top margin could be 8px wider.",
      ),
    );
  }
  if (!st.email) {
    list.push(setControlValue('form.review-form input[name="email"]', "reviewer@bombadil.test"));
  }
  return list;
});

const toggleAndSubmitGuestForm = actions(() => {
  const st = guestState.current;
  const ctrl = guestControls.current;
  if (!st.onReviewFile || !st.hasReviewForm || st.busy) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.separateCheckbox) list.push({ Click: ctrl.separateCheckbox });
  if (ctrl.requireChangesCheckbox) list.push({ Click: ctrl.requireChangesCheckbox });
  if (ctrl.submitButton && submittedCount.current < 5) {
    list.push({ Click: ctrl.submitButton });
  }
  return list;
});

const viewerZoomActions = actions(() => {
  const ctrl = guestControls.current;
  if (!guestState.current.onReviewFile) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.zoomIn) list.push({ Click: ctrl.zoomIn });
  if (ctrl.zoomOut) list.push({ Click: ctrl.zoomOut });
  return list;
});

const reloadAction = actions(() => {
  if (lastActionSummary.current.kind === "Reload") return [];
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "guestReviewPace" ? [] : [pace()],
);
const targetViewportActions = createTargetViewportActions(viewportSize);

export const reviewGuidesGuestActions = weighted([
  [45, paceAction],
  [45, openFileFromGuide],
  [45, fillGuestFormActions],
  [35, toggleAndSubmitGuestForm],
  [14, viewerZoomActions],
  [8, back],
  [8, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
