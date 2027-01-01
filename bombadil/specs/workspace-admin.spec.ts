/**
 * Bombadil property-based specification: Phase 4 — API Access, MCP Access,
 * Storage Inspection & Supporting Routes
 * Routes: /settings/api-access, /settings/mcp-access, /storage, /changelog
 *
 * Exercises creating and dismissing scoped API keys, switching MCP chat app
 * setup guides, inspecting storage usage breakdown, switching storage cleanup
 * category tabs and sort direction (read-only / non-destructive preview only),
 * viewing the changelog, reload persistence, and responsive layouts.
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

const adminState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const keyNameInput = doc.querySelector<HTMLInputElement>('#api-access form input[maxlength="100"]');
  const tokenBox = doc.querySelector<HTMLElement>('[aria-label="Newly created API key"]');
  const tokenInput = tokenBox?.querySelector<HTMLInputElement>("input[readonly]");
  const mcpSetupGroup = doc.querySelector<HTMLElement>("#mcp-access .setup");
  const selectedMcpApp =
    doc.querySelector<HTMLInputElement>('#mcp-access input[name="app"]:checked')?.value ?? "";
  const storageHeading = normalizeText(doc.querySelector(".overview h2")?.textContent ?? "");
  const storageTables = doc.querySelectorAll(".breakdown table").length;
  const activeCleanupTab = normalizeText(
    doc.querySelector('.cleanup .tabs button[aria-pressed="true"]')?.textContent ?? "",
  );
  const cleanupDialogOpen = Boolean(doc.querySelector<HTMLDialogElement>(".cleanup dialog[open]"));

  return {
    pathname,
    heading: normalizeText(doc.querySelector("main h1")?.textContent ?? ""),
    keyName: keyNameInput?.value ?? "",
    hasCreatedToken: Boolean(tokenBox && tokenInput?.value),
    selectedMcpApp,
    mcpSetupLabel: mcpSetupGroup?.getAttribute("aria-label") ?? "",
    storageHeading,
    storageTables,
    activeCleanupTab,
    cleanupDialogOpen,
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const h1 = state.document.querySelector("main h1, .overview h2");
  return { allReachable: !h1 || isHorizontallyWithinViewport(h1, win) };
});

const adminControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const pathname = state.window.location.pathname;

  const createKeyBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("#api-access form button")).find(
    (b) => b.textContent?.trim() === "Create API key",
  );
  const dismissKeyBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("#api-access .result-box button")).find(
    (b) => b.textContent?.trim() === "Dismiss key",
  );

  const mcpAppLabels = Array.from(doc.querySelectorAll<HTMLLabelElement>("#mcp-access .apps label"))
    .map((label) => toClickTarget(label, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const cleanupTabs = Array.from(doc.querySelectorAll<HTMLButtonElement>(".cleanup .tabs button"))
    .filter((b) => b.getAttribute("aria-pressed") !== "true")
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const sortDirectionBtn = doc.querySelector<HTMLButtonElement>(".cleanup button.direction");

  return {
    pathname,
    createKeyButton: toClickTarget(createKeyBtn ?? null, doc, win),
    dismissKeyButton: toClickTarget(dismissKeyBtn ?? null, doc, win),
    mcpAppLabels,
    cleanupTabs,
    sortDirectionButton: toClickTarget(sortDirectionBtn, doc, win),
  };
}).setStateKeyBehavior("excluded");

// Cap API key creations per run so we stay well below 20/hr rate limit.
const apiKeyPostCount = extract((state) => {
  const entries = state.window.performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  return entries.filter(
    (e) =>
      (e.initiatorType === "fetch" || e.initiatorType === "xmlhttprequest") &&
      e.name.endsWith("/api/api-keys"),
  ).length;
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setWorkspaceAdminControl");
const navigateTo = registerNavigateAction("navigateWorkspaceAdminRoute");
const pace = registerPaceAction("workspaceAdminPace", 400);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * WA01: Creating an API key with a non-blank name reveals the one-time token
 * box within 4 seconds, and clicking "Dismiss key" hides it immediately.
 */
export const wa01_creatingAndDismissingApiKey = always(() => {
  const before = adminState.current;
  if (before.pathname !== "/settings/api-access") return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click") return true;
    if (last.name === "Create API key" && before.keyName.trim().length > 0) {
      return eventually(() => {
        const cur = lastActionSummary.current;
        if (
          adminState.current.pathname !== "/settings/api-access" ||
          cur.kind === "Reload" ||
          (cur.kind === "Custom" && cur.name === "navigateWorkspaceAdminRoute")
        ) {
          return true;
        }
        return adminState.current.hasCreatedToken && adminState.current.keyName === "";
      }).within(4, "seconds");
    }
    if (last.name === "Dismiss key" && before.hasCreatedToken) {
      return eventually(() => {
        if (adminState.current.pathname !== "/settings/api-access") return true;
        return !adminState.current.hasCreatedToken;
      }).within(2, "seconds");
    }
    return true;
  });
});

/**
 * WA02: On /settings/mcp-access, selecting a chat app updates the setup panel
 * aria-label to match the selected app within 2 seconds.
 */
export const wa02_mcpSetupAgreesWithSelectedApp = always(() => {
  const before = adminState.current;
  if (before.pathname !== "/settings/mcp-access") return true;
  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.tag !== "label" || !last.name) return true;
    const expectedApp = last.name;
    return eventually(() => {
      const after = adminState.current;
      return (
        after.pathname !== "/settings/mcp-access" ||
        after.mcpSetupLabel === `${expectedApp} setup`
      );
    }).within(2, "seconds");
  });
});

/**
 * WA03: On /storage, both breakdown tables ("Files and screenshots" and
 * "Other content") render with a total content summary.
 */
export const wa03_storageBreakdownRendersCleanly = always(() => {
  const st = adminState.current;
  if (st.pathname !== "/storage" || !st.storageHeading) return true;
  return st.storageHeading.includes("total content") && st.storageTables === 2;
});

/**
 * WA04: Visiting /inbox redirects cleanly to /issues.
 */
export const wa04_inboxRedirectsToIssues = always(() => {
  const st = adminState.current;
  return st.pathname !== "/inbox";
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

function justNavigatedOrReloaded(): boolean {
  const last = lastActionSummary.current;
  return last.kind === "Reload" || last.name === "navigateWorkspaceAdminRoute";
}

function justClickedApiKeyAction(): boolean {
  const last = lastActionSummary.current;
  return last.kind === "Click" && (last.name === "Create API key" || last.name === "Dismiss key");
}

const apiKeyActions = actions(() => {
  const ctrl = adminControls.current;
  const st = adminState.current;
  if (ctrl.pathname !== "/settings/api-access" || justNavigatedOrReloaded()) return [];
  const list: ActionTemplate[] = [];
  if (st.hasCreatedToken && ctrl.dismissKeyButton) {
    list.push({ Click: ctrl.dismissKeyButton });
  }
  if (!st.keyName && apiKeyPostCount.current < 4) {
    list.push(setControlValue('#api-access form input[maxlength="100"]', "CI Webhook Key"));
    list.push(setControlValue('#api-access form input[maxlength="100"]', "Support Desk Integration"));
  } else if (st.keyName && ctrl.createKeyButton && apiKeyPostCount.current < 4) {
    list.push({ Click: ctrl.createKeyButton });
  }
  return list;
});

const mcpActions = actions(() => {
  const ctrl = adminControls.current;
  // Wait one step after full-page route navigation so SvelteKit finishes hydrating radio bindings.
  if (ctrl.pathname !== "/settings/mcp-access" || justNavigatedOrReloaded()) {
    return [];
  }
  return ctrl.mcpAppLabels.map((t): ActionTemplate => ({ Click: t }));
});

const storageActions = actions(() => {
  const ctrl = adminControls.current;
  if (ctrl.pathname !== "/storage" || justNavigatedOrReloaded()) return [];
  const list: ActionTemplate[] = [];
  for (const tab of ctrl.cleanupTabs) list.push({ Click: tab });
  if (ctrl.sortDirectionButton) list.push({ Click: ctrl.sortDirectionButton });
  return list;
});

const routeNavigationActions = actions(() => {
  if (justClickedApiKeyAction()) return [];
  const current = adminState.current.pathname;
  const routes = ["/settings/api-access", "/settings/mcp-access", "/storage", "/changelog", "/inbox"];
  return routes.filter((r) => r !== current).map((r) => navigateTo(r));
});

const reloadAction = actions(() => {
  if (lastActionSummary.current.kind === "Reload" || justClickedApiKeyAction()) return [];
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "workspaceAdminPace" ? [] : [pace()],
);
const targetViewportActions = createTargetViewportActions(viewportSize);

export const workspaceAdminActions = weighted([
  [45, paceAction],
  [35, apiKeyActions],
  [30, mcpActions],
  [30, storageActions],
  [22, routeNavigationActions],
  [8, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
