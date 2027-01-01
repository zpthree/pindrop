/**
 * Bombadil property-based specification: Phase 2 — Projects, Organization
 * Settings & User Profiles
 * Routes: /projects, /settings/organization, /users/:id
 *
 * Exercises creating projects (valid, whitespace-invalid, cancel), toggling
 * visitor issue settings, renaming the organization, updating session
 * duration, navigating to team member profiles, reload persistence, and
 * responsive layouts.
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
// Allow expected 400 validation errors on intentional invalid project name submits.
const apiTelemetry = createApiTelemetryExtractor(
  (pathname, _search, status) => pathname === "/api/projects" && status === 400,
);

const workspaceState = extract((state) => {
  const doc = state.document;
  const pathname = state.window.location.pathname;
  const newProjectDialog = findOpenDialog(doc, "New project");

  if (pathname === "/projects") {
    const projectRows = Array.from(doc.querySelectorAll<HTMLTableRowElement>("table.data-table tbody tr"))
      .filter((tr) => tr.querySelector("th[scope='row']"))
      .map((tr) => ({
        name: normalizeText(tr.querySelector("th[scope='row']")?.textContent ?? ""),
        visitorLabel: normalizeText(tr.querySelector("td:nth-of-type(1)")?.textContent ?? ""),
      }));
    const nameInput = newProjectDialog?.querySelector<HTMLInputElement>("form input");
    const submitBtn = newProjectDialog?.querySelector<HTMLButtonElement>("form button:not([type='button'])");
    const dialogErr = normalizeText(
      newProjectDialog?.querySelector('p.error[role="alert"]')?.textContent ?? "",
    );
    return {
      route: "projects" as const,
      projectRows,
      projectCount: projectRows.length,
      dialogOpen: Boolean(newProjectDialog),
      dialogBusy: Boolean(submitBtn?.disabled),
      dialogName: nameInput?.value ?? "",
      dialogError: dialogErr,
      orgName: "",
      orgNotice: "",
      sessionChoice: "",
      profileHeading: "",
      profileSummary: "",
    };
  }

  if (pathname === "/settings/organization") {
    const orgInput = doc.querySelector<HTMLInputElement>('section.settings-section form input[maxlength="80"]');
    const sessionSelect = doc.querySelector<HTMLSelectElement>("#session-duration select");
    const notices = Array.from(doc.querySelectorAll('[role="status"]'))
      .map((el) => normalizeText(el.textContent ?? ""))
      .join(" | ");
    return {
      route: "organization" as const,
      projectRows: [] as Array<{ name: string; visitorLabel: string }>,
      projectCount: 0,
      dialogOpen: false,
      dialogBusy: false,
      dialogName: "",
      dialogError: "",
      orgName: orgInput?.value ?? "",
      orgNotice: notices,
      sessionChoice: sessionSelect?.value ?? "",
      profileHeading: "",
      profileSummary: "",
    };
  }

  if (/^\/users\/[a-f0-9]{24}$/.test(pathname)) {
    return {
      route: "profile" as const,
      projectRows: [] as Array<{ name: string; visitorLabel: string }>,
      projectCount: 0,
      dialogOpen: false,
      dialogBusy: false,
      dialogName: "",
      dialogError: "",
      orgName: "",
      orgNotice: "",
      sessionChoice: "",
      profileHeading: normalizeText(doc.querySelector(".profile-summary h2")?.textContent ?? ""),
      profileSummary: normalizeText(doc.querySelector(".profile-summary small")?.textContent ?? ""),
    };
  }

  return {
    route: "other" as const,
    projectRows: [] as Array<{ name: string; visitorLabel: string }>,
    projectCount: 0,
    dialogOpen: false,
    dialogBusy: false,
    dialogName: "",
    dialogError: "",
    orgName: "",
    orgNotice: "",
    sessionChoice: "",
    profileHeading: "",
    profileSummary: "",
  };
});

const controlReachability = extract((state) => {
  const win = state.window;
  const doc = state.document;
  const dialog = findOpenDialog(doc, "New project");
  if (dialog) {
    return { allReachable: isHorizontallyWithinViewport(dialog, win) };
  }
  const h1 = doc.querySelector("main h1, .profile-summary h2");
  return { allReachable: !h1 || isHorizontallyWithinViewport(h1, win) };
});

const workspaceControls = extract((state) => {
  const doc = state.document;
  const win = state.window;
  const pathname = state.window.location.pathname;
  const dialog = findOpenDialog(doc, "New project");

  const newProjectBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => !b.closest("dialog") && b.textContent?.trim() === "New project",
  );
  const dialogSubmit = dialog?.querySelector<HTMLButtonElement>("form button:not([type='button'])") ?? null;
  const dialogClose = dialog?.querySelector<HTMLButtonElement>("button.close") ?? null;

  const visitorToggles = Array.from(
    doc.querySelectorAll<HTMLButtonElement>('button[aria-controls^="visitor-"]'),
  )
    .map((b) => toClickTarget(b, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const openPopoverCheckboxes = Array.from(
    doc.querySelectorAll<HTMLInputElement>('.visitor-settings input[type="checkbox"]'),
  )
    .map((cb) => toClickTarget(cb, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const orgSaveBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.trim() === "Save name",
  );
  const sessionSaveBtn = Array.from(doc.querySelectorAll<HTMLButtonElement>("button")).find(
    (b) => b.textContent?.trim() === "Save session duration",
  );

  const profileLinks = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href^="/users/"]'))
    .slice(0, 3)
    .map((a) => toClickTarget(a, doc, win))
    .filter((t): t is ClickTarget => t !== null);

  const projectsNav = doc.querySelector<HTMLAnchorElement>('.primary-nav a[href="/projects"]');

  return {
    pathname,
    hydrated:
      pathname !== "/settings/organization" ||
      Boolean(doc.querySelector("#session-duration button.fn-select")),
    newProjectButton: toClickTarget(newProjectBtn ?? null, doc, win),
    dialogSubmit: toClickTarget(dialogSubmit, doc, win),
    dialogClose: toClickTarget(dialogClose, doc, win),
    visitorToggles,
    openPopoverCheckboxes,
    orgSaveButton: toClickTarget(orgSaveBtn ?? null, doc, win),
    sessionSaveButton: toClickTarget(sessionSaveBtn ?? null, doc, win),
    profileLinks,
    projectsNav: toClickTarget(projectsNav, doc, win),
  };
}).setStateKeyBehavior("excluded");

const setControlValue = registerSetControlValueAction("setProjectOrgControl");
const navigateTo = registerNavigateAction("navigateProjectOrgRoute");
const pace = registerPaceAction("projectOrgPace", 400);

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

export const g03_noUnexpectedApiHttpErrors = always(
  () => apiTelemetry.current.unexpectedApiErrors.length === 0,
);

export const g05_noHorizontalOverflow = always(() => !hasHorizontalOverflow.current);

export const g06_primaryControlsReachable = always(() => controlReachability.current.allReachable);

/**
 * P01: Creating a project with a valid non-blank name closes the dialog and
 * adds the trimmed project name to the table within 4 seconds.
 */
export const p01_creatingProjectAddsRow = always(() => {
  const before = workspaceState.current;
  if (before.route !== "projects" || !before.dialogOpen || before.dialogBusy) return true;
  const trimmed = before.dialogName.trim();
  if (!trimmed) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Create project") return true;
    return eventually(() => {
      const after = workspaceState.current;
      return (
        after.route === "projects" &&
        !after.dialogOpen &&
        after.projectCount === before.projectCount + 1 &&
        after.projectRows.some((r) => r.name === trimmed)
      );
    }).within(4, "seconds");
  });
});

/**
 * P02: Submitting a whitespace-only project name is rejected with an inline
 * error alert and leaves projectCount unchanged.
 */
export const p02_whitespaceProjectNameRejected = always(() => {
  const before = workspaceState.current;
  if (
    before.route !== "projects" ||
    !before.dialogOpen ||
    before.dialogBusy ||
    before.dialogName.length === 0 ||
    before.dialogName.trim().length > 0
  ) {
    return true;
  }

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Create project") return true;
    return eventually(() => {
      const after = workspaceState.current;
      return (
        after.route === "projects" &&
        after.dialogOpen &&
        !after.dialogBusy &&
        after.dialogError.length > 0 &&
        after.projectCount === before.projectCount
      );
    }).within(4, "seconds");
  });
});

/**
 * P03: Closing the "New project" dialog creates no project.
 */
export const p03_closingNewProjectDialogCreatesNoRow = always(() => {
  const before = workspaceState.current;
  if (before.route !== "projects" || !before.dialogOpen || before.dialogBusy) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Close") return true;
    return eventually(() => {
      const after = workspaceState.current;
      return !after.dialogOpen && after.projectCount === before.projectCount;
    }).within(2, "seconds");
  });
});

/**
 * P05: Saving a new organization name displays "Organization name saved."
 * within 4 seconds.
 */
export const p05_orgRenameSaves = always(() => {
  const before = workspaceState.current;
  if (before.route !== "organization" || !before.orgName.trim()) return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Save name") return true;
    return eventually(() => {
      const after = workspaceState.current;
      const cur = lastActionSummary.current;
      if (after.route !== "organization" || cur.kind === "Reload") return true;
      return after.orgNotice.includes("Organization name saved.");
    }).within(4, "seconds");
  });
});

/**
 * P06: Saving a changed session duration displays "Session duration saved."
 * within 4 seconds.
 */
export const p06_sessionDurationSaves = always(() => {
  const before = workspaceState.current;
  if (before.route !== "organization") return true;

  return next(() => {
    const last = lastActionSummary.current;
    if (last.kind !== "Click" || last.name !== "Save session duration") return true;
    return eventually(() => {
      const after = workspaceState.current;
      const cur = lastActionSummary.current;
      if (after.route !== "organization" || cur.kind === "Reload") return true;
      return after.orgNotice.includes("Session duration saved.");
    }).within(4, "seconds");
  });
});

/**
 * P07: Any visited /users/:id profile renders a non-empty name and role/count
 * summary.
 */
export const p07_userProfileRendersSummary = always(() => {
  const st = workspaceState.current;
  if (st.route !== "profile") return true;
  if (!st.profileHeading) return true; // transient loading frame
  return st.profileSummary.includes("projects") && st.profileSummary.includes("issue");
});

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const openNewProjectAction = actions(() => {
  const st = workspaceState.current;
  const ctrl = workspaceControls.current;
  // Cap at 5 total projects (2 seeded + 3 created) so we never trip 20/hr rate limit.
  if (st.route !== "projects" || st.dialogOpen || st.projectCount >= 5 || !ctrl.newProjectButton) {
    return [];
  }
  return [{ Click: ctrl.newProjectButton }];
});

const editNewProjectDialogActions = actions(() => {
  const st = workspaceState.current;
  const ctrl = workspaceControls.current;
  if (st.route !== "projects" || !st.dialogOpen || st.dialogBusy) return [];
  const list: ActionTemplate[] = [];
  if (!st.dialogName) {
    list.push(setControlValue('dialog[aria-label="New project"] input', "Docs Portal"));
    list.push(setControlValue('dialog[aria-label="New project"] input', "  Mobile App  "));
    list.push(setControlValue('dialog[aria-label="New project"] input', "   "));
  } else {
    if (ctrl.dialogSubmit) list.push({ Click: ctrl.dialogSubmit });
  }
  if (ctrl.dialogClose) list.push({ Click: ctrl.dialogClose });
  return list;
});

const visitorSettingsActions = actions(() => {
  const st = workspaceState.current;
  const ctrl = workspaceControls.current;
  if (st.route !== "projects" || st.dialogOpen) return [];
  if (ctrl.openPopoverCheckboxes.length > 0) {
    return ctrl.openPopoverCheckboxes.slice(0, 1).map((t): ActionTemplate => ({ Click: t }));
  }
  return ctrl.visitorToggles.map((t): ActionTemplate => ({ Click: t }));
});

const orgSettingsActions = actions(() => {
  const st = workspaceState.current;
  const ctrl = workspaceControls.current;
  if (st.route !== "organization" || !ctrl.hydrated) return [];
  const list: ActionTemplate[] = [];
  const names = ["Acme Product QA", "Pindrop Testing Team", "Bombadil Studio"];
  for (const name of names) {
    if (name !== st.orgName) {
      list.push(setControlValue('section.settings-section form input[maxlength="80"]', name));
    }
  }
  if (ctrl.orgSaveButton) list.push({ Click: ctrl.orgSaveButton });
  for (const choice of ["7", "14", "30", "unlimited"]) {
    if (choice !== st.sessionChoice) {
      list.push(setControlValue("#session-duration select", choice));
    }
  }
  if (ctrl.sessionSaveButton) list.push({ Click: ctrl.sessionSaveButton });
  return list;
});

const routeSwitchActions = actions(() => {
  const st = workspaceState.current;
  const ctrl = workspaceControls.current;
  const last = lastActionSummary.current;
  if (
    st.dialogOpen ||
    (last.kind === "Click" &&
      (last.name === "Save name" || last.name === "Save session duration"))
  ) {
    return [];
  }
  const list: ActionTemplate[] = [];
  if (st.route !== "organization") list.push(navigateTo("/settings/organization"));
  if (st.route !== "projects" && ctrl.projectsNav) list.push({ Click: ctrl.projectsNav });
  else if (st.route !== "projects") list.push(navigateTo("/projects"));
  for (const link of ctrl.profileLinks) list.push({ Click: link });
  return list;
});

const reloadAction = actions(() => {
  const st = workspaceState.current;
  const last = lastActionSummary.current;
  if (
    st.dialogOpen ||
    last.kind === "Reload" ||
    (last.kind === "Click" &&
      (last.name === "Save name" || last.name === "Save session duration"))
  ) {
    return [];
  }
  return ["Reload"];
});

const paceAction = actions(() =>
  lastActionSummary.current.name === "projectOrgPace" ? [] : [pace()],
);
const targetViewportActions = createTargetViewportActions(viewportSize);

export const projectsAndProfilesActions = weighted([
  [45, paceAction],
  [22, openNewProjectAction],
  [55, editNewProjectDialogActions],
  [18, visitorSettingsActions],
  [35, orgSettingsActions],
  [18, routeSwitchActions],
  [8, reloadAction],
  [6, targetViewportActions],
  [3, viewports],
  [4, scroll],
]);
