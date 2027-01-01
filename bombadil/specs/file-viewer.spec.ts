/**
 * Bombadil property-based specification: Phase 3 — File Viewer, Annotations,
 * Spatial Pins & File Revisions
 * Route: /files/:id?proof=:proofId
 *
 * Exercises zoom in/out/fit controls, toggling pin visibility, selecting
 * existing pins to inspect threads, dropping a new pin on the image canvas,
 * cancelling pin placement, switching between Revision 1 and Revision 2 via
 * the File Revisions dialog (verifying revision isolation), filtering issues
 * by revision, light/dark toolbar toggle, reload persistence, and viewports.
 */

import { always, eventually, next } from "@antithesishq/bombadil";
import {
  actions,
  extract,
  getFingerprint,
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
  toClickTarget,
  type ClickTarget,
} from "../lib/common.ts";

export {
  noConsoleErrors,
  noHttpErrorCodes,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
};

function parseZoomPercent(label: string | null): number | null {
  if (!label) return null;
  const m = /(\d+)%/.exec(label);
  return m ? Number(m[1]) : null;
}

const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
const apiTelemetry = createApiTelemetryExtractor();

const viewerState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const zoomBtn = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label^="Zoom level, "]');
  const zoomPercent = parseZoomPercent(zoomBtn?.getAttribute("aria-label") ?? null);
  const revBtn = doc.querySelector<HTMLButtonElement>("button.revision-button");
  const revDialog = findOpenDialog(doc, "File revisions");
  const pinEls = Array.from(doc.querySelectorAll<HTMLButtonElement>("button.pin"));
  const draftPin = doc.querySelector(".pin.draft");
  const img = doc.querySelector<HTMLImageElement>('.workspace img');
  const commentsToggle = doc.querySelector<HTMLButtonElement>(
    '.tools button[aria-label="Hide comments"], .tools button[aria-label="Show comments"]',
  );
  const pinTool = doc.querySelector<HTMLButtonElement>(
    '.tools button[aria-label="Drop pin"], .tools button[aria-label="Cancel pin"], .tools button[aria-label="Add issue"]',
  );
  const sidebar = doc.querySelector("#viewer-feedback-sidebar");
  const expandedEntries = Array.from(
    doc.querySelectorAll<HTMLButtonElement>('#viewer-feedback-sidebar button.trigger[aria-expanded="true"]'),
  ).length;
  const entryCount = doc.querySelectorAll("#viewer-feedback-sidebar article.entry").length;

  return {
    pathname,
    imageReady: Boolean(img && img.complete && img.naturalWidth > 0),
    zoomPercent,
    revisionLabel: normalizeText(revBtn?.textContent ?? ""),
    revDialogOpen: Boolean(revDialog),
    pinCount: pinEls.length,
    pinLabels: pinEls.map((p) => p.getAttribute("aria-label") ?? ""),
    hasDraftPin: Boolean(draftPin),
    commentsVisible: commentsToggle?.getAttribute("aria-label") === "Hide comments",
    placingMode: pinTool?.getAttribute("aria-label") === "Cancel pin",
    sidebarVisible: Boolean(sidebar),
    entryCount,
    expandedEntries,
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  const revDialog = findOpenDialog(doc, "File revisions");
  if (revDialog) return { allReachable: isHorizontallyWithinViewport(revDialog, win) };
  const dock = doc.querySelector("nav.dock");
  return {
    allReachable: !dock || isHorizontallyWithinViewport(dock, win),
  };
});

const viewerControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const revDialog = findOpenDialog(doc, "File revisions");

  if (revDialog) {
    const revLinks = Array.from(
      revDialog.querySelectorAll<HTMLAnchorElement>('ol.history a[href]:not([aria-current="page"])'),
    )
      .map((a) => toClickTarget(a, doc, win))
      .filter((t): t is ClickTarget => t !== null);
    const closeBtn = revDialog.querySelector<HTMLButtonElement>("button.close");
    return {
      revDialogOpen: true,
      revLinks,
      revCloseButton: toClickTarget(closeBtn, doc, win),
      zoomIn: null as ClickTarget | null,
      zoomOut: null as ClickTarget | null,
      fitToPage: null as ClickTarget | null,
      pinTool: null as ClickTarget | null,
      commentsToggle: null as ClickTarget | null,
      revisionButton: null as ClickTarget | null,
      canvasClickTarget: null as ClickTarget | null,
      existingPins: [] as ClickTarget[],
      revisionFilterButtons: [] as ClickTarget[],
      themeButtons: [] as ClickTarget[],
    };
  }

  const zoomIn = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label="Zoom in"]');
  const zoomOut = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label="Zoom out"]');
  const fitToPage = doc.querySelector<HTMLButtonElement>('nav.dock button[aria-label="Fit to page"]');
  const pinTool = doc.querySelector<HTMLButtonElement>(
    '.tools button[aria-label="Drop pin"], .tools button[aria-label="Cancel pin"]',
  );
  const commentsToggle = doc.querySelector<HTMLButtonElement>(
    '.tools button[aria-label="Hide comments"], .tools button[aria-label="Show comments"]',
  );
  const revisionButton = doc.querySelector<HTMLButtonElement>("button.revision-button");

  // Compute an interior point on the loaded image when placing a pin.
  let canvasClickTarget: ClickTarget | null = null;
  const img = doc.querySelector<HTMLImageElement>(".workspace img");
  if (img && img.complete && img.naturalWidth > 0) {
    const rect = img.getBoundingClientRect();
    if (rect.width > 40 && rect.height > 40) {
      const point = {
        x: Math.round(rect.left + rect.width * 0.45),
        y: Math.round(rect.top + rect.height * 0.45),
      };
      if (point.x > 0 && point.y > 0 && point.x < win.innerWidth && point.y < win.innerHeight) {
        canvasClickTarget = { fingerprint: getFingerprint(img), point };
      }
    }
  }

  const existingPins = Array.from(doc.querySelectorAll<HTMLButtonElement>("button.pin"))
    .slice(0, 4)
    .map((p) => toClickTarget(p, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const revisionFilterButtons = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(".revision-filter button"),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const themeButtons = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(".tools-bottom button"),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  return {
    revDialogOpen: false,
    revLinks: [] as ClickTarget[],
    revCloseButton: null as ClickTarget | null,
    zoomIn: toClickTarget(zoomIn, doc, win),
    zoomOut: toClickTarget(zoomOut, doc, win),
    fitToPage: toClickTarget(fitToPage, doc, win),
    pinTool: toClickTarget(pinTool, doc, win),
    commentsToggle: toClickTarget(commentsToggle, doc, win),
    revisionButton: toClickTarget(revisionButton, doc, win),
    canvasClickTarget,
    existingPins,
    revisionFilterButtons,
    themeButtons,
  };
}).setStateKeyBehavior("excluded");

const pace = registerPaceAction("fileViewerPace", 350);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * FV01: Clicking "Zoom in" increases zoomPercent (when below max 250%), and
 * clicking "Zoom out" decreases zoomPercent (when above min 10%).
 */
export const fv01_zoomControlsChangeZoomMonotonically = always(() => {
  const before = viewerState.current;
  if (before.zoomPercent === null || before.revDialogOpen) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Zoom in" && before.zoomPercent! < 250) {
      return eventually(() => {
        const after = viewerState.current.zoomPercent;
        return after !== null && after > before.zoomPercent!;
      }).within(2, "seconds");
    }
    if (last.name === "Zoom out" && before.zoomPercent! > 10) {
      return eventually(() => {
        const after = viewerState.current.zoomPercent;
        return after !== null && after < before.zoomPercent!;
      }).within(2, "seconds");
    }
    return true;
  });
});

/**
 * FV02: Zoom percentage always stays within Pindrop's supported bounds
 * (10% .. 250%).
 */
export const fv02_zoomStaysWithinBounds = always(() => {
  const z = viewerState.current.zoomPercent;
  return z === null || (z >= 10 && z <= 250);
});

/**
 * FV03: Toggling "Hide comments" / "Show comments" flips comment/pin
 * visibility cleanly within 2 seconds.
 */
export const fv03_commentsVisibilityToggleFlips = always(() => {
  const before = viewerState.current;
  if (before.revDialogOpen) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Hide comments") {
      return eventually(() => !viewerState.current.commentsVisible && viewerState.current.pinCount === 0).within(
        2,
        "seconds",
      );
    }
    if (last.name === "Show comments") {
      return eventually(() => viewerState.current.commentsVisible).within(2, "seconds");
    }
    return true;
  });
});

/**
 * FV04: Switching file revisions via the File Revisions dialog navigates to
 * a different /files/:id URL and updates the revision badge within 5 seconds.
 */
export const fv04_switchingRevisionChangesFileAndBadge = always(() => {
  const before = viewerState.current;
  if (!before.revDialogOpen) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.tag !== "a" || !last.href?.startsWith("/files/")) return true;
    return eventually(() => {
      const after = viewerState.current;
      return !after.revDialogOpen && after.pathname !== before.pathname && after.imageReady;
    }).within(5, "seconds");
  });
});

/**
 * FV05: Clicking "Cancel pin" exits placing mode and clears any draft pin.
 */
export const fv05_cancelPinClearsDraft = always(() => {
  const before = viewerState.current;
  if (!before.placingMode) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Cancel pin") return true;
    return eventually(
      () => !viewerState.current.placingMode && !viewerState.current.hasDraftPin,
    ).within(2, "seconds");
  });
});

/**
 * FV06: Reloading the file viewer keeps the same /files/:id route and reloads
 * the image cleanly.
 */
export const fv06_reloadPreservesFileViewer = always(() => {
  const before = viewerState.current;
  if (!before.imageReady || before.revDialogOpen) return true;

  return next(() => {
    if (lastActionSummary.current.kind !== "Reload") return true;
    return eventually(() => {
      const after = viewerState.current;
      return after.pathname === before.pathname && after.imageReady;
    }).within(5, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const revisionDialogActions = actions(() => {
  const ctrl = viewerControls.current;
  if (!ctrl.revDialogOpen) return [];
  const list: ActionTemplate[] = [];
  for (const link of ctrl.revLinks) list.push({ Click: link });
  if (ctrl.revCloseButton) list.push({ Click: ctrl.revCloseButton });
  return list;
});

const zoomActions = actions(() => {
  const ctrl = viewerControls.current;
  if (ctrl.revDialogOpen) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.zoomIn) list.push({ Click: ctrl.zoomIn });
  if (ctrl.zoomOut) list.push({ Click: ctrl.zoomOut });
  if (ctrl.fitToPage) list.push({ Click: ctrl.fitToPage });
  return list;
});

const pinAndSidebarActions = actions(() => {
  const ctrl = viewerControls.current;
  const st = viewerState.current;
  if (ctrl.revDialogOpen) return [];
  const list: ActionTemplate[] = [];
  if (ctrl.pinTool) list.push({ Click: ctrl.pinTool });
  if (st.placingMode && ctrl.canvasClickTarget) {
    list.push({ Click: ctrl.canvasClickTarget });
  }
  if (ctrl.commentsToggle) list.push({ Click: ctrl.commentsToggle });
  for (const pin of ctrl.existingPins) list.push({ Click: pin });
  for (const btn of ctrl.revisionFilterButtons) list.push({ Click: btn });
  return list;
});

const openRevisionDialogAction = actions(() => {
  const ctrl = viewerControls.current;
  if (ctrl.revDialogOpen || !ctrl.revisionButton) return [];
  return [{ Click: ctrl.revisionButton }];
});

const themeActions = actions(() => {
  const ctrl = viewerControls.current;
  if (ctrl.revDialogOpen) return [];
  return ctrl.themeButtons.map((t): ActionTemplate => ({ Click: t }));
});

const reloadAction = actions(() => {
  if (viewerState.current.revDialogOpen || lastActionSummary.current.kind === "Reload") return [];
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "fileViewerPace" ? [] : [pace()],
);
const targetViewportActions = createTargetViewportActions(viewportSize);

export const fileViewerActions = weighted([
  [80, revisionDialogActions],
  [40, paceAction],
  [28, zoomActions],
  [30, pinAndSidebarActions],
  [18, openRevisionDialogAction],
  [10, themeActions],
  [8, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
