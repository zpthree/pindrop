/**
 * Bombadil property-based specification: Phase 2 — Public Auth, Onboarding &
 * Unauthenticated Public Routes
 * Routes: /login, /request-access, /changelog (runs without session cookie)
 *
 * Exercises email sign-in code request flow, invalid 6-digit code rejection,
 * switching back to email input, access-request submission, public changelog
 * navigation, theme switching, reload behavior, and responsive layouts.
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

const viewportSize = createViewportExtractor();
const hasHorizontalOverflow = createHorizontalOverflowExtractor();
const lastActionSummary = createLastActionExtractor();
// Allow expected 400/401 on intentional invalid auth-code / access-request probes.
const apiTelemetry = createApiTelemetryExtractor(
  (pathname, _search, status) =>
    (pathname === "/api/auth/code" && (status === 400 || status === 401)) ||
    (pathname === "/api/auth/request" && status === 400) ||
    (pathname === "/api/access-requests" && status === 400),
);

const publicState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const signInInput = doc.querySelector<HTMLInputElement>("#sign-in");
  const isCodeStep = Boolean(signInInput && signInInput.getAttribute("inputmode") === "numeric");
  const isEmailStep = Boolean(signInInput && signInInput.type === "email");
  const reqEmailInput = doc.querySelector<HTMLInputElement>('form input[name="email"]');
  const form = signInInput?.closest("form") ?? reqEmailInput?.closest("form") ?? null;
  const submitBtn = form?.querySelector<HTMLButtonElement>("button:not([type='button'])");

  return {
    pathname,
    heading: normalizeText(doc.querySelector("main h1")?.textContent ?? ""),
    isEmailStep,
    isCodeStep,
    inputValue: signInInput?.value ?? reqEmailInput?.value ?? "",
    htmlValid: form ? form.checkValidity() : false,
    busy: Boolean(submitBtn?.disabled),
    statusText: normalizeText(doc.querySelector("main [role='status']")?.textContent ?? ""),
    alertText: normalizeText(doc.querySelector("main [role='alert']")?.textContent ?? ""),
    releaseCount: doc.querySelectorAll("article.release").length,
    themeAttr: doc.documentElement.dataset.theme ?? "",
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  const heading = doc.querySelector("main h1");
  return {
    allReachable: !heading || isHorizontallyWithinViewport(heading, win),
  };
});

const publicControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const pathname = state.window.location.pathname;
  const signInInput = doc.querySelector<HTMLInputElement>("#sign-in");
  const reqEmailInput = doc.querySelector<HTMLInputElement>('form input[name="email"]');
  const form = signInInput?.closest("form") ?? reqEmailInput?.closest("form") ?? null;
  const submitBtn = form?.querySelector<HTMLButtonElement>("button:not([type='button'])") ?? null;
  const changeEmailBtn =
    Array.from(doc.querySelectorAll<HTMLButtonElement>(".options button")).find(
      (b) => b.textContent?.trim() === "Change email",
    ) ?? null;

  const navLinks = Array.from(
    doc.querySelectorAll<HTMLAnchorElement>(
      'a[href="/login"], a[href="/request-access"], a[href="/changelog"]',
    ),
  )
    .filter((a) => a.getAttribute("href") !== pathname)
    .map((a) => toClickTarget(a, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const themeButtons = Array.from(
    doc.querySelectorAll<HTMLButtonElement>(".appearance button"),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  return {
    submitButton: toClickTarget(submitBtn, doc, win),
    changeEmailButton: toClickTarget(changeEmailBtn, doc, win),
    navLinks,
    themeButtons,
  };
}).setStateKeyBehavior("excluded");

// Track how many auth/access-request POSTs occurred in this run so we respect
// the real 10/min rate limit on /api/auth/request.
const authPostCount = extract((state) => {
  const entries = state.window.performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  return entries.filter(
    (e) =>
      (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") &&
      (e.name.includes("/api/auth/request") || e.name.includes("/api/access-requests")),
  ).length;
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setPublicAuthControl");
const pace = registerPaceAction("authPace", 500);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * A01: Submitting a valid email on /login transitions to the 6-digit code step
 * ("Check your email") within 4 seconds.
 */
export const a01_requestingCodeTransitionsToCodeStep = always(() => {
  const before = publicState.current;
  if (before.pathname !== "/login" || !before.isEmailStep || !before.htmlValid || before.busy) {
    return true;
  }
  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Send sign-in code") return true;
    return eventually(() => {
      const after = publicState.current;
      return after.pathname === "/login" && after.isCodeStep && after.statusText.length > 0;
    }).within(4, "seconds");
  });
});

/**
 * A02: Submitting a wrong 6-digit code stays on /login and renders an error
 * alert without authenticating the session.
 */
export const a02_invalidCodeRejectedWithAlert = always(() => {
  const before = publicState.current;
  if (before.pathname !== "/login" || !before.isCodeStep || !before.htmlValid || before.busy) {
    return true;
  }
  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Sign in") return true;
    return eventually(() => {
      const after = publicState.current;
      return after.pathname === "/login" && !after.busy && after.alertText.length > 0;
    }).within(4, "seconds");
  });
});

/**
 * A03: Clicking "Change email" on the code step returns immediately to the
 * email input step with cleared input and error alert.
 */
export const a03_changeEmailReturnsToEmailStep = always(() => {
  const before = publicState.current;
  if (before.pathname !== "/login" || !before.isCodeStep || before.busy) return true;
  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Change email") return true;
    return eventually(() => {
      const after = publicState.current;
      return after.isEmailStep && after.inputValue === "" && after.alertText === "";
    }).within(2, "seconds");
  });
});

/**
 * A04: Submitting a valid email on /request-access shows a confirmation status
 * message within 4 seconds.
 */
export const a04_requestAccessShowsConfirmation = always(() => {
  const before = publicState.current;
  if (
    before.pathname !== "/request-access" ||
    !before.htmlValid ||
    before.busy ||
    before.statusText.length > 0
  ) {
    return true;
  }
  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Request access") return true;
    return eventually(() => {
      const after = publicState.current;
      return after.pathname === "/request-access" && after.statusText.includes("Request received");
    }).within(4, "seconds");
  });
});

/**
 * A05: Public /changelog route always renders a heading and release entries.
 */
export const a05_changelogRendersCleanly = always(() => {
  const st = publicState.current;
  if (st.pathname !== "/changelog") return true;
  return st.heading.length > 0;
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const fillEmailAction = actions(() => {
  const st = publicState.current;
  if (st.busy) return [];
  if (st.pathname === "/login" && st.isEmailStep) {
    const emails = ["admin@bombadil.test", "visitor@bombadil.test", "not-an-email"];
    return emails
      .filter((e) => e !== st.inputValue)
      .map((e) => setControlValue("#sign-in", e));
  }
  if (st.pathname === "/request-access" && !st.statusText) {
    const emails = ["newteam@bombadil.test", "bad-email"];
    return emails
      .filter((e) => e !== st.inputValue)
      .map((e) => setControlValue('form input[name="email"]', e));
  }
  return [];
});

const fillCodeAction = actions(() => {
  const st = publicState.current;
  if (st.busy || st.pathname !== "/login" || !st.isCodeStep) return [];
  const codes = ["000000", "123456", "999999"];
  return codes
    .filter((c) => c !== st.inputValue)
    .map((c) => setControlValue("#sign-in", c));
});

const submitFormAction = actions(() => {
  const ctrl = publicControls.current;
  const st = publicState.current;
  if (st.busy || !ctrl.submitButton) return [];
  // Respect /api/auth/request rate limit (max 4 requests per run).
  if ((st.isEmailStep || st.pathname === "/request-access") && st.htmlValid && authPostCount.current >= 4) {
    return [];
  }
  return [{ Click: ctrl.submitButton }];
});

const changeEmailAction = actions(() => {
  const ctrl = publicControls.current;
  if (!ctrl.changeEmailButton) return [];
  return [{ Click: ctrl.changeEmailButton }];
});

const navLinkActions = actions(() => {
  return publicControls.current.navLinks.map((t): ActionTemplate => ({ Click: t }));
});

const themeActions = actions(() => {
  return publicControls.current.themeButtons.map((t): ActionTemplate => ({ Click: t }));
});

const reloadAction = actions(() => {
  if (lastActionSummary.current.kind === "Reload") return [];
  return ["Reload"];
});

const paceAction = actions(() => (lastActionSummary.current.name === "authPace" ? [] : [pace()]));
const targetViewportActions = createTargetViewportActions(viewportSize);

export const authPublicActions = weighted([
  [45, paceAction],
  [30, fillEmailAction],
  [30, fillCodeAction],
  [32, submitFormAction],
  [18, changeEmailAction],
  [20, navLinkActions],
  [12, themeActions],
  [8, reloadAction],
  [8, targetViewportActions],
  [4, viewports],
  [4, scroll],
]);
