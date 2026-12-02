/**
 * One `use:app` visit: one registry route in one theme, in the running app.
 *
 * Browser and static apps get a fresh guarded context per visit (app-runner guardedContext: requests to a
 * port the run does not hold, to an owner port or off the machine are aborted and recorded), with the
 * theme's prefers-color-scheme and the fixed clock. Electron apps reuse their first window: storage
 * cleared, the route's URL, the theme's color scheme, then a reload.
 *
 * In capture's order: load the route, wait for waitFor (when the route has no steps), switch the theme
 * the way the registry's verify.darkSwitch says (light on an entry with a storage verify.lightSwitch: the
 * value is written before the page loads, see capture themePlan; light on an entry with verify.lightSteps:
 * those steps, unless the route sets skipLightSteps), run the route's steps, wait for
 * waitFor, screenshot.
 * Shell apps (verify.sidebar) then get the sidebar toggle clicked, a screenshot, and the toggle clicked
 * again. Last, up to MAX_HOVERS visible, enabled buttons and links outside any form are hovered. Every
 * click and Enter or Space press goes through the safety rules first (safety.ts); a refused step is
 * recorded and never run, and the visit stops there, like a failed one.
 */
import { guardedContext, OWNER_PORTS, type RunningApp, splitBlocked } from "../app-runner";
import { fixClock, runSteps, SCREENSHOT_OPTIONS, type Step, switchSteps, themePlan } from "../capture";
import type { RouteSpec } from "../registry";
import type { Action, Theme, Visit } from "./log";
import { shotName } from "./log";
import { activates, describeElement, type ElementInfo, HOVER_SELECTOR, hoverTargets, stepRefusal, stepSelector } from "./safety";
import { Data, Effect } from "effect";

export interface VisitTarget {
  running: RunningApp;
  /** The Chromium the run's browser and static visits use (unused for Electron). */
  browser?: any;
  /** The path a screenshot file name is written to (checked: no symlink on the way, inside the out dir). */
  shotPath: (file: string) => string;
  /** Writes a screenshot to the path; refuses an existing file. */
  writeShot: (path: string, png: Buffer) => void;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const firstLine = (error: unknown) => (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 300);

interface Surface {
  page: any;
  url: string;
  load: () => Promise<void>;
  blocked: () => string[];
  close: () => Promise<void>;
}

/** Electron: the first window's URL (without its hash) at the run's first visit. */
const electronHome = new WeakMap<RunningApp, string>();

function openSurface(target: VisitTarget, route: RouteSpec, theme: Theme, plan: ReturnType<typeof themePlan>): Promise<Surface> {
  return Effect.runPromise(openSurfaceEffect(target, route, theme, plan));
}

/** A visit that cannot open its surface: a route use:app cannot drive, a server with no URL, a Playwright step that failed. */
class VisitError extends Data.TaggedError("VisitError")<{ readonly message: string; readonly cause?: unknown }> {}

/** One Playwright step: a rejection fails with VisitError, the same message. */
const step = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, VisitError> =>
  Effect.tryPromise({ try: async () => evaluate(), catch: (cause) => new VisitError({ message: cause instanceof Error ? cause.message : String(cause), cause }) });

const openSurfaceEffect = (target: VisitTarget, route: RouteSpec, theme: Theme, plan: ReturnType<typeof themePlan>): Effect.Effect<Surface, VisitError> =>
  Effect.gen(function* () {
    const { running } = target;
    if (running.electron) {
      const electron = running.electron;
      const page = yield* step<any>(() => electron.window());
      const before = running.blocked?.().length ?? 0;
      if (!electronHome.has(running)) electronHome.set(running, String(page.url()).split("#")[0]!);
      const home = electronHome.get(running)!;
      const path = route.path ?? "";
      if (path && path !== "/" && path !== "main" && !path.startsWith("#")) return yield* new VisitError({ message: `use:app drives the first Electron window only; route ${route.id} names ${path}` });
      const url = path.startsWith("#") ? `${home}${path}` : home;
      yield* step(() => page.emulateMedia({ colorScheme: theme }));
      if (route.viewport) yield* step(() => page.setViewportSize(route.viewport));
      yield* step(() => fixClock(electron.app.context()));
      const load = async () => {
        await page.evaluate(
          ({ url, storage }: { url: string; storage: Record<string, string> }) => {
            const win = globalThis as any;
            win.localStorage.clear();
            win.sessionStorage.clear();
            for (const [key, value] of Object.entries(storage)) win.localStorage.setItem(key, value);
            if (win.location.href !== url) win.history.replaceState(null, "", url);
          },
          { url, storage: plan.init?.storage ?? {} },
        );
        await page.reload({ waitUntil: "load", timeout: 60_000 });
      };
      return { page, url, load, blocked: () => (running.blocked?.() ?? []).slice(before), close: async () => undefined };
    }
    if (!running.baseUrl) return yield* new VisitError({ message: `${running.app.id}: the runner read no URL from the server output` });
    const { context, blocked } = yield* step(() => guardedContext(target.browser, running, { colorScheme: theme, ...(route.viewport ? { viewport: route.viewport } : {}) }));
    return yield* Effect.gen(function* () {
      if (plan.init) {
        const storage = plan.init.storage;
        yield* step(() =>
          context.addInitScript((storage: Record<string, string>) => {
            try {
              for (const [key, value] of Object.entries(storage)) (globalThis as any).localStorage.setItem(key, value);
            } catch {
              // opaque-origin frames have no storage
            }
          }, storage),
        );
      }
      yield* step(() => fixClock(context));
      const page = yield* step<any>(() => context.newPage());
      const url = plan.url(`${running.baseUrl}${route.path || "/"}`);
      return { page, url, load: () => page.goto(url, { waitUntil: "load", timeout: 60_000 }), blocked, close: () => context.close().catch(() => undefined) };
    }).pipe(Effect.onError(() => Effect.ignore(step(() => context.close().catch(() => undefined)))));
  });

/** Records console errors, page errors, failed requests and responses >= 400 into the visit; returns the unsubscribe. */
function watch(page: any, visit: Visit): () => void {
  const handlers: Record<string, (event: any) => void> = {
    console: (message) => {
      // A request the guard blocked is reported in `blocked`, not again as a console error.
      if (message.type() === "error" && !/net::ERR_BLOCKED_BY_CLIENT/.test(message.text())) visit.consoleErrors.push(message.text().slice(0, 300));
    },
    pageerror: (error) => visit.consoleErrors.push(`pageerror: ${String(error?.message ?? error).slice(0, 300)}`),
    requestfailed: (request) => {
      const why = request.failure()?.errorText ?? "failed";
      // Blocked by the guard (reported in `blocked`) or cancelled by the page itself (navigation, unmount).
      if (!/ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/.test(why)) visit.failedRequests.push(`${request.method()} ${request.url()}: ${why}`);
    },
    response: (response) => {
      if (response.status() >= 400) visit.failedRequests.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    },
  };
  for (const [event, handler] of Object.entries(handlers)) page.on(event, handler);
  return () => {
    for (const [event, handler] of Object.entries(handlers)) page.off(event, handler);
  };
}

/** The guard's entries split like verify:apps: expected only for an unbound named profile port that is no owner port. */
function splitVisitBlocked(running: RunningApp, entries: string[]): { blocked: string[]; expectedBlocked: string[] } {
  const owner = (entry: string) => {
    try {
      const url = new URL(entry.slice(entry.indexOf(" ") + 1));
      return OWNER_PORTS.includes(Number(url.port || (url.protocol === "https:" || url.protocol === "wss:" ? 443 : 80)));
    } catch {
      return false;
    }
  };
  const { unexpected, expected } = splitBlocked(running, entries);
  return { blocked: [...unexpected, ...expected.filter(owner)], expectedBlocked: expected.filter((entry) => !owner(entry)) };
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Visits one route in one theme. Never throws: every failure is a recorded action. */
export async function visitRoute(target: VisitTarget, route: RouteSpec, theme: Theme): Promise<Visit> {
  const app = target.running.app;
  const plan = themePlan(app, theme, route);
  const visit: Visit = { route: route.id, theme, url: "", themeMethod: plan.method, actions: [], screenshots: [], consoleErrors: [], failedRequests: [], blocked: [], expectedBlocked: [] };
  const record = (action: Action) => {
    visit.actions.push(action);
    return action.ok;
  };
  // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
  /** Runs `work` as one action; false when it failed. */
  const act = async (kind: Action["kind"], what: string, work: () => Promise<unknown>) => {
    try {
      await work();
      return record({ kind, target: what, ok: true });
    } catch (error) {
      return record({ kind, target: what, ok: false, error: firstLine(error) });
    }
  };

  let surface: Surface | undefined;
  let unwatch: (() => void) | undefined;
  try {
    surface = await openSurface(target, route, theme, plan);
    const { page } = surface;
    visit.url = surface.url;
    unwatch = watch(page, visit);

    // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
    /** A registry step, run only when the safety rules let it. */
    const step = async (s: Step, origin: string, kind: Action["kind"] = "step") => {
      const what = `${origin}${s.action}${s.target !== undefined ? ` ${s.target}` : ""}${s.value !== undefined ? ` ${s.value}` : ""}`;
      try {
        let refused = stepRefusal(s, null);
        if (!refused && activates(s)) {
          const selector = stepSelector(s);
          // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
          const info: ElementInfo = selector
            ? await page.locator(selector).first().evaluate(describeElement, undefined, { timeout: 15_000 })
            : await page.evaluateHandle(() => (globalThis as any).document.activeElement ?? (globalThis as any).document.body).then(async (handle: any) => {
                try {
                  return await handle.evaluate(describeElement);
                } finally {
                  await handle.dispose();
                }
              });
          refused = stepRefusal(s, info);
        }
        if (refused) return record({ kind, target: what, ok: false, refused });
        await runSteps(page, [s]);
        return record({ kind, target: what, ok: true });
      } catch (error) {
        return record({ kind, target: what, ok: false, error: firstLine(error) });
      }
    };
    const waitFor = () => act("step", `waitFor ${route.waitFor}`, () => page.locator(route.waitFor).first().waitFor({ state: "visible", timeout: 30_000 }));
    // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
    const shoot = (label: string) =>
      act("screenshot", label, async () => {
        await sleep(300);
        const path = target.shotPath(shotName(route.id, theme, visit.screenshots.length + 1, label));
        target.writeShot(path, await page.screenshot(SCREENSHOT_OPTIONS));
        visit.screenshots.push(path);
      });

    // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
    /** Ends the visit early (a failed or refused step): the screenshot shows where it stopped. */
    const stop = async () => {
      await shoot("stopped");
      return visit;
    };

    if (!(await act("goto", surface.url, surface.load))) return visit;
    await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined);
    const steps = route.steps ?? [];
    if (!steps.length && route.waitFor && !(await waitFor())) return await stop();

    // The theme, the way capture switches it: darkSwitch clicks and steps, and lightSteps, go through the safety rules.
    const origin = theme === "light" ? "lightSteps " : "darkSwitch ";
    for (const s of switchSteps(app, theme, route)) if (!(await step(s, origin))) return await stop();
    if (plan.method === "attribute" && !(await act("step", "darkSwitch attribute data-theme=dark", () => plan.afterLoad(page, undefined as never)))) return await stop();

    for (const s of steps) if (!(await step(s, ""))) return await stop();
    if (steps.length && route.waitFor && !(await waitFor())) return await stop();
    if (plan.method === "attribute" && !(await act("step", "theme check", () => plan.verify(page)))) return await stop();
    await page.mouse.move(0, 0);
    await shoot("loaded");

    const sidebar = app.verify?.sidebar;
    if (sidebar) {
      const toggle = sidebar.toggle ?? ".ds-sidebar-toggle";
      if ((await page.locator(toggle).count()) === 0) {
        record({ kind: "sidebar-toggle", target: toggle, ok: true, skipped: `no ${toggle} on the page` });
      } else if (await step({ action: "click", target: `${toggle} >> nth=0` }, "", "sidebar-toggle")) {
        await page.mouse.move(0, 0);
        await shoot("sidebar-toggled");
        await step({ action: "click", target: `${toggle} >> nth=0` }, "restore ", "sidebar-toggle");
      }
    }

    const handles: any[] = await page.$$(HOVER_SELECTOR);
    try {
      const infos = await Promise.all(handles.map((handle) => handle.evaluate(describeElement).catch(() => null)));
      for (const i of hoverTargets(infos)) await act("hover", infos[i]!.name, () => handles[i].hover({ timeout: 2_000 }));
    } finally {
      await Promise.all(handles.map((handle) => handle.dispose().catch(() => undefined)));
    }
    await page.mouse.move(0, 0).catch(() => undefined);
  } catch (error) {
    // Opening the page failed (goto), or the page went away mid-visit.
    record({ kind: surface ? "step" : "goto", target: surface ? "visit" : route.path, ok: false, error: firstLine(error) });
  } finally {
    unwatch?.();
    if (surface) Object.assign(visit, splitVisitBlocked(target.running, surface.blocked()));
    await surface?.close();
    for (const key of ["consoleErrors", "failedRequests", "blocked", "expectedBlocked"] as const) visit[key] = [...new Set(visit[key])];
  }
  return visit;
}
