/**
 * Shared Bombadil helpers, extractors, and action builders reused across all
 * Pindrop workflow specifications.
 *
 * Unexported functions/constants are purely helpers for spec modules; each
 * spec explicitly exports its own properties and top-level action generator.
 */

import {
  actions,
  extract,
  getFingerprint,
  registerCustomAction,
  type ActionTemplate,
  type Fingerprint,
  type Point,
} from "@antithesishq/bombadil/browser";

export type ClickTarget = {
  fingerprint: Fingerprint;
  point: Point;
};

export type LastActionSummary = {
  kind: string;
  name: string | null;
  tag: string | null;
  href: string | null;
  keyCode: number | null;
};

export const TARGET_VIEWPORTS: ReadonlyArray<{ width: number; height: number }> = [
  { width: 360, height: 780 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 900 },
  { width: 1440, height: 900 },
];

export function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function literalRegexp(value: string): { Regexp: string } {
  return { Regexp: value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") };
}

export function centerPoint(el: Element): Point | null {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
  };
}

export function toClickTarget(el: Element | null, doc: Document, win: Window): ClickTarget | null {
  if (!el) return null;
  if (el.getAttribute("aria-disabled") === "true") return null;
  if (el instanceof HTMLButtonElement && el.disabled) return null;
  if (el instanceof HTMLInputElement && el.disabled) return null;
  if (el instanceof HTMLTextAreaElement && el.disabled) return null;
  if (el instanceof HTMLSelectElement && el.disabled) return null;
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

export function isHorizontallyWithinViewport(el: Element | null, win: Window): boolean {
  if (!el) return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.left >= -1 && rect.right <= win.innerWidth + 1;
}

export function findOpenDialog(doc: Document, ariaLabel?: string): HTMLDialogElement | null {
  const selector = ariaLabel ? `dialog[aria-label="${ariaLabel}"]` : "dialog[open]";
  const dialog = doc.querySelector<HTMLDialogElement>(selector);
  return dialog && dialog.open ? dialog : null;
}

export function dialogBackdropTarget(
  dialog: HTMLDialogElement,
  doc: Document,
): ClickTarget | null {
  const rect = dialog.getBoundingClientRect();
  if (rect.left > 8 && rect.top > 8) {
    const point = {
      x: Math.max(2, Math.floor(rect.left / 2)),
      y: Math.max(2, Math.floor(rect.top / 2)),
    };
    if (doc.elementFromPoint(point.x, point.y) === dialog) {
      return { fingerprint: getFingerprint(dialog), point };
    }
  }
  return null;
}

export function createViewportExtractor() {
  return extract((state) => ({
    width: state.window.innerWidth,
    height: state.window.innerHeight,
  }));
}

export function createHorizontalOverflowExtractor() {
  return extract(
    (state) => state.document.documentElement.scrollWidth > state.window.innerWidth,
  );
}

export function createLastActionExtractor() {
  return extract((state): LastActionSummary => {
    const action = state.lastAction;
    if (!action) {
      return { kind: "none", name: null, tag: null, href: null, keyCode: null };
    }
    if (typeof action === "string") {
      return { kind: action, name: null, tag: null, href: null, keyCode: null };
    }
    if ("Click" in action) {
      return {
        kind: "Click",
        name:
          action.Click.fingerprint.accessibleName ??
          action.Click.fingerprint.textContent ??
          null,
        tag: action.Click.fingerprint.tag ?? null,
        href: action.Click.fingerprint.href ?? null,
        keyCode: null,
      };
    }
    if ("PressKey" in action) {
      return {
        kind: "PressKey",
        name: null,
        tag: null,
        href: null,
        keyCode: action.PressKey.code,
      };
    }
    if ("Custom" in action) {
      return {
        kind: "Custom",
        name: action.Custom.name,
        tag: null,
        href: null,
        keyCode: null,
      };
    }
    return {
      kind: Object.keys(action)[0] ?? "other",
      name: null,
      tag: null,
      href: null,
      keyCode: null,
    };
  }).setStateKeyBehavior("excluded");
}

/**
 * Observational API telemetry via PerformanceResourceTiming.
 * `expected4xxPaths`: list of path prefixes/exact paths where HTTP 400/401/404
 * is intentionally exercised by negative test actions in that spec.
 */
export function createApiTelemetryExtractor(
  allowStatus?: (pathname: string, search: string, status: number) => boolean,
) {
  return extract((state) => {
    const origin = state.window.location.origin;
    const entries = state.window.performance.getEntriesByType(
      "resource",
    ) as PerformanceResourceTiming[];
    const unexpectedApiErrors: Array<{ path: string; status: number }> = [];
    let apiFetchCount = 0;
    let latestApiStatus: number | null = null;
    let latestApiPath: string | null = null;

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
      apiFetchCount += 1;
      if (status > 0) {
        latestApiStatus = status;
        latestApiPath = parsed.pathname + parsed.search;
      }
      if (status >= 500) {
        unexpectedApiErrors.push({ path: parsed.pathname + parsed.search, status });
      } else if (status >= 400) {
        if (!allowStatus || !allowStatus(parsed.pathname, parsed.search, status)) {
          unexpectedApiErrors.push({ path: parsed.pathname + parsed.search, status });
        }
      }
    }

    return {
      apiFetchCount,
      latestApiStatus,
      latestApiPath,
      unexpectedApiErrors,
      resourceBufferNearFull: entries.length >= 245,
    };
  }).setStateKeyBehavior("excluded");
}

export function createTargetViewportActions(
  viewportCell: { readonly current: { width: number; height: number } },
) {
  return actions(() => {
    const current = viewportCell.current;
    return TARGET_VIEWPORTS.filter(
      (vp) => vp.width !== current.width || vp.height !== current.height,
    ).map((vp): ActionTemplate => ({ SetViewport: vp }));
  });
}

/**
 * Realistic human think-time pause action so API-heavy specs stay well under
 * Pindrop's real 180 req/min per-user rate limit without modifying app code.
 */
export function registerPaceAction(name = "pace", delayMs = 350) {
  return registerCustomAction<[]>(name, async () => {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  });
}

/**
 * Navigates to a same-origin route path cleanly via `window.location.assign`.
 */
export function registerNavigateAction(name = "navigateTo") {
  return registerCustomAction<[string]>(name, async (_doc, win, targetPath) => {
    win.location.assign(targetPath);
  });
}

/**
 * Sets an `<input>`, `<textarea>`, or `<select>` matched by CSS selector and
 * dispatches native `input` + `change` events so Svelte bindings update cleanly.
 */
export function registerSetControlValueAction(name = "setControlValue") {
  return registerCustomAction<[string, string]>(
    name,
    async (document, _window, selector, value) => {
      const el = document.querySelector(selector);
      if (!el) return;
      if (el instanceof HTMLInputElement && !el.disabled) {
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (el instanceof HTMLTextAreaElement && !el.disabled) {
        el.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        setter?.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (el instanceof HTMLSelectElement && !el.disabled) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        setter?.call(el, value);
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      }
    },
  );
}
