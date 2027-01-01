/**
 * Bombadil property-based specification: Phase 4 — Notifications & Settings
 * Routes: /notifications, /settings/profile, /settings/appearance,
 *         /settings/email-notifications, /settings/white-labeling, /settings/reviews
 *
 * Exercises notification filter tabs, toggling individual read/unread state,
 * "Mark all as read", unread badge consistency, profile updates, appearance
 * theme switching, email notification preferences, white-labeling updates &
 * presets, review guide overview, reload persistence, and responsive layouts.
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

const settingsState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const tabUnreadText = doc.querySelector(".filter-tab .tab-count")?.textContent?.trim() ?? "";
  const unreadTabCount = /^\d+$/.test(tabUnreadText) ? Number(tabUnreadText) : 0;
  const bellBadgeText =
    doc.querySelector('a[aria-label^="Notifications"] .badge, a[href="/notifications"] .nav-count, a[href="/notifications"] .unread-count')
      ?.textContent?.trim() ?? "";
  const bellCount = /^\d+$/.test(bellBadgeText) ? Number(bellBadgeText) : null;

  const firstNameInput = doc.querySelector<HTMLInputElement>('input[autocomplete="given-name"]');
  const lastNameInput = doc.querySelector<HTMLInputElement>('input[autocomplete="family-name"]');
  const usernameInput = doc.querySelector<HTMLInputElement>('input[autocomplete="username"]');
  const brandNameInput = doc.querySelector<HTMLInputElement>('#branding form input[maxlength="60"]');
  const statusNotices = Array.from(doc.querySelectorAll('[role="status"]'))
    .map((el) => normalizeText(el.textContent ?? ""))
    .join(" | ");

  return {
    pathname,
    heading: normalizeText(doc.querySelector("main h1")?.textContent ?? ""),
    unreadTabCount,
    bellCount,
    notificationRows: doc.querySelectorAll(".notification-row").length,
    unreadRows: doc.querySelectorAll(".notification-row.unread").length,
    firstName: firstNameInput?.value ?? "",
    lastName: lastNameInput?.value ?? "",
    username: usernameInput?.value ?? "",
    brandAppName: brandNameInput?.value ?? "",
    themeAttr: doc.documentElement.dataset.theme ?? "",
    statusNotices,
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const h1 = state.document.querySelector("main h1");
  return { allReachable: !h1 || isHorizontallyWithinViewport(h1, win) };
});

const settingsControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const pathname = state.window.location.pathname;

  const filterTabs = Array.from(doc.querySelectorAll<HTMLAnchorElement>(".filter-tabs a.filter-tab"))
    .filter((a) => a.getAttribute("aria-current") !== "page")
    .map((a) => toClickTarget(a, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const readToggles = Array.from(doc.querySelectorAll<HTMLButtonElement>("button.read-toggle"))
    .slice(0, 3)
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const markAllBtn = doc.querySelector<HTMLButtonElement>("button.mark-all-btn");

  const profileSubmit = Array.from(doc.querySelectorAll<HTMLButtonElement>("#profile form button")).find(
    (b) => b.textContent?.trim() === "Update profile",
  );

  const themeCards = Array.from(
    doc.querySelectorAll<HTMLButtonElement>('#appearance button, #appearance [role="radio"]'),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const brandSwatches = Array.from(doc.querySelectorAll<HTMLButtonElement>("#branding .swatch"))
    .slice(0, 4)
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const brandSave = Array.from(doc.querySelectorAll<HTMLButtonElement>("#branding form button")).find(
    (b) => b.textContent?.trim() === "Save branding",
  );

  const emailCheckboxes = Array.from(
    doc.querySelectorAll<HTMLInputElement>('main input[type="checkbox"]'),
  )
    .slice(0, 3)
    .map((cb) => toClickTarget(cb, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  return {
    pathname,
    filterTabs,
    readToggles,
    markAllButton: toClickTarget(markAllBtn, doc, win),
    profileSubmit: toClickTarget(profileSubmit ?? null, doc, win),
    themeCards,
    brandSwatches,
    brandSave: toClickTarget(brandSave ?? null, doc, win),
    emailCheckboxes,
  };
}).setStateKeyBehavior("excluded");

// Cap branding PATCH calls so we stay well below 30/hr.
const brandingPatchCount = extract((state) => {
  const entries = state.window.performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  return entries.filter(
    (e) =>
      (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") &&
      e.name.includes("/api/branding"),
  ).length;
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setNotifSettingsControl");
const navigateTo = registerNavigateAction("navigateNotifSettingsRoute");
const pace = registerPaceAction("notifSettingsPace", 400);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * NS01: Unread notification counts are always non-negative.
 */
export const ns01_unreadCountNeverNegative = always(() => {
  const st = settingsState.current;
  return st.unreadTabCount >= 0 && (st.bellCount === null || st.bellCount >= 0);
});

/**
 * NS02: Toggling "Mark read" decrements unreadTabCount by 1; toggling
 * "Mark unread" increments unreadTabCount by 1 within 4 seconds.
 */
export const ns02_toggleReadUpdatesUnreadCount = always(() => {
  const before = settingsState.current;
  if (before.pathname !== "/notifications") return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Mark read" && before.unreadTabCount > 0) {
      return eventually(() => {
        const cur = lastActionSummary.current;
        if (
          settingsState.current.pathname !== "/notifications" ||
          cur.kind === "Reload" ||
          (cur.kind === "Custom" && cur.name === "navigateNotifSettingsRoute")
        ) {
          return true;
        }
        return settingsState.current.unreadTabCount === before.unreadTabCount - 1;
      }).within(4, "seconds");
    }
    if (last.name === "Mark unread") {
      return eventually(() => {
        const cur = lastActionSummary.current;
        if (
          settingsState.current.pathname !== "/notifications" ||
          cur.kind === "Reload" ||
          (cur.kind === "Custom" && cur.name === "navigateNotifSettingsRoute")
        ) {
          return true;
        }
        return settingsState.current.unreadTabCount === before.unreadTabCount + 1;
      }).within(4, "seconds");
    }
    return true;
  });
});

/**
 * NS03: Clicking "Mark all as read" drops unreadTabCount to 0 within 4 seconds.
 */
export const ns03_markAllReadClearsUnreadCount = always(() => {
  const before = settingsState.current;
  if (before.pathname !== "/notifications" || before.unreadTabCount === 0) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Mark all as read") return true;
    return eventually(() => {
      const cur = lastActionSummary.current;
      if (
        settingsState.current.pathname !== "/notifications" ||
        cur.kind === "Reload" ||
        (cur.kind === "Custom" && cur.name === "navigateNotifSettingsRoute")
      ) {
        return true;
      }
      return settingsState.current.unreadTabCount === 0;
    }).within(4, "seconds");
  });
});

/**
 * NS04: Saving valid profile changes shows "Profile saved." within 4 seconds.
 */
export const ns04_profileUpdateSaves = always(() => {
  const before = settingsState.current;
  if (
    before.pathname !== "/settings/profile" ||
    !before.firstName.trim() ||
    !before.lastName.trim() ||
    !/^[A-Za-z][A-Za-z0-9_]{2,31}$/.test(before.username)
  ) {
    return true;
  }

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Update profile") return true;
    return eventually(() => {
      const cur = lastActionSummary.current;
      if (
        settingsState.current.pathname !== "/settings/profile" ||
        cur.kind === "Reload" ||
        (cur.kind === "Custom" && cur.name === "navigateNotifSettingsRoute")
      ) {
        return true;
      }
      return settingsState.current.statusNotices.includes("Profile saved.");
    }).within(4, "seconds");
  });
});

/**
 * NS05: Saving valid white-labeling settings shows "Branding saved." within 4s.
 */
export const ns05_brandingUpdateSaves = always(() => {
  const before = settingsState.current;
  if (before.pathname !== "/settings/white-labeling" || !before.brandAppName.trim()) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Save branding") return true;
    return eventually(() => {
      const cur = lastActionSummary.current;
      if (
        settingsState.current.pathname !== "/settings/white-labeling" ||
        cur.kind === "Reload" ||
        (cur.kind === "Custom" && cur.name === "navigateNotifSettingsRoute")
      ) {
        return true;
      }
      return settingsState.current.statusNotices.includes("Branding saved.");
    }).within(4, "seconds");
  });
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function justNavigatedOrReloaded(): boolean {
  const last = lastActionSummary.current;
  return last.kind === "Reload" || (last.kind === "Custom" && last.name === "navigateNotifSettingsRoute");
}

function justSubmittedAsyncMutation(): boolean {
  const last = lastActionSummary.current;
  return (
    last.kind === "Click" &&
    (last.name === "Update profile" ||
      last.name === "Save branding" ||
      last.name === "Mark read" ||
      last.name === "Mark unread" ||
      last.name === "Mark all as read")
  );
}

const notificationActions = actions(() => {
  const ctrl = settingsControls.current;
  if (ctrl.pathname !== "/notifications" || justNavigatedOrReloaded()) return [];
  const list: ActionTemplate[] = [];
  for (const tab of ctrl.filterTabs) list.push({ Click: tab });
  for (const toggle of ctrl.readToggles) list.push({ Click: toggle });
  if (ctrl.markAllButton) list.push({ Click: ctrl.markAllButton });
  return list;
});

const profileActions = actions(() => {
  const ctrl = settingsControls.current;
  const st = settingsState.current;
  if (ctrl.pathname !== "/settings/profile" || justNavigatedOrReloaded()) return [];
  const list: ActionTemplate[] = [];
  const firstNames = ["Alex", "Jordan", "Taylor"];
  for (const fn of firstNames) {
    if (fn !== st.firstName) list.push(setControlValue('input[autocomplete="given-name"]', fn));
  }
  if (ctrl.profileSubmit) list.push({ Click: ctrl.profileSubmit });
  return list;
});

const appearanceActions = actions(() => {
  const ctrl = settingsControls.current;
  if (ctrl.pathname !== "/settings/appearance" || justNavigatedOrReloaded()) return [];
  return ctrl.themeCards.map((t): ActionTemplate => ({ Click: t }));
});

const brandingActions = actions(() => {
  const ctrl = settingsControls.current;
  const st = settingsState.current;
  if (ctrl.pathname !== "/settings/white-labeling" || justNavigatedOrReloaded()) return [];
  const list: ActionTemplate[] = [];
  const names = ["pindrop", "Acme QA", "Studio Notes"];
  for (const name of names) {
    if (name !== st.brandAppName) {
      list.push(setControlValue('#branding form input[maxlength="60"]', name));
    }
  }
  for (const sw of ctrl.brandSwatches) list.push({ Click: sw });
  if (ctrl.brandSave && brandingPatchCount.current < 4) {
    list.push({ Click: ctrl.brandSave });
  }
  return list;
});

const emailSettingsActions = actions(() => {
  const ctrl = settingsControls.current;
  if (ctrl.pathname !== "/settings/email-notifications" || justNavigatedOrReloaded()) return [];
  return ctrl.emailCheckboxes.map((t): ActionTemplate => ({ Click: t }));
});

const routeNavigationActions = actions(() => {
  if (justSubmittedAsyncMutation()) return [];
  const current = settingsState.current.pathname;
  const routes = [
    "/notifications",
    "/settings/profile",
    "/settings/appearance",
    "/settings/email-notifications",
    "/settings/white-labeling",
    "/settings/reviews",
  ];
  return routes.filter((r) => r !== current).map((r) => navigateTo(r));
});

const reloadAction = actions(() => {
  if (lastActionSummary.current.kind === "Reload" || justSubmittedAsyncMutation()) return [];
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "notifSettingsPace" ? [] : [pace()],
);
const targetViewportActions = createTargetViewportActions(viewportSize);

export const notificationsAndSettingsActions = weighted([
  [45, paceAction],
  [35, notificationActions],
  [30, profileActions],
  [25, appearanceActions],
  [30, brandingActions],
  [20, emailSettingsActions],
  [22, routeNavigationActions],
  [8, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
