/**
 * Deterministic capture of registry routes, generalized from verification/docs-system/lib/capture.ts.
 *
 * The settings (CONTEXT_OPTIONS, LAUNCH_OPTIONS, SCREENSHOT_OPTIONS, DETERMINISM_CSS) are copied from
 * the docs-system harness; every rollout tool that opens a browser on an app uses them.
 *
 * captureRoute shoots one route in one theme. Browser and static apps get a fresh guarded context per
 * shot (app-runner guardedContext: requests to ports the run did not start and to non-loopback hosts
 * are aborted and recorded). It waits for the page, network quiet, fonts and images, runs the route's
 * navigation-only steps, then shoots until two frames 250 ms apart are byte-identical (up to 12).
 *
 * Theme: the registry's `verify.darkSwitch` (attribute, storage, click, query or navigation-only steps)
 * switches away from the app's default theme (light, or dark on dark-first surfaces); the context's
 * prefers-color-scheme always matches the theme. Without a darkSwitch, prefers-color-scheme is the
 * only switch. A light-dark app that boots dark names a storage `verify.lightSwitch`: every light shot
 * writes it into localStorage before the page loads (init script, so it holds across navigation-only
 * route steps). An app whose theme outlives a visit (saved on its server) names `verify.lightSteps`:
 * every light shot runs them where a dark shot runs darkSwitch's steps (check/uncheck keep both idempotent).
 *
 * Time: every capture context gets a fixed clock (FIXED_TIME) before the page loads, so "5 minutes
 * ago" and today's date render the same in every run. Electron: each shot resets the window (storage
 * cleared, the route's URL, prefers-color-scheme of the shot's theme, the fixed clock) and reloads it,
 * so no shot inherits the previous one's theme or state.
 */
import { type AppEntry, lightSeed, lightSteps, type RouteSpec } from "./registry";
import { Data, Effect } from "effect";
import { guardedContext, splitBlocked, type RunningApp } from "./app-runner";
import { safeSegment } from "./safe-paths";
import type { Box, Theme } from "./snapshot-set";

export const CONTEXT_OPTIONS = {
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
  reducedMotion: "reduce",
  colorScheme: "light",
  locale: "en-US",
  timezoneId: "UTC",
  hasTouch: false,
  isMobile: false,
} as const;

/**
 * Chromium launch flags for repeatable pixels. Without them, anti-aliased
 * rounded corners (table corners, scrollbar thumbs, code panels) came out
 * ±1 in a channel from run to run: partial re-raster of invalidated tiles
 * and GPU compositing. Scrollbars stay visible because themes style them
 * (Playwright hides them in headless mode by default).
 *
 * handleSIG* false: Playwright's own handlers close the browser and call
 * process.exit(130) before the tool can stop the app it started, leaving the
 * app's process groups orphaned. Tools install app-runner's
 * installSignalHandlers instead.
 */
export const LAUNCH_OPTIONS = {
  headless: true,
  handleSIGINT: false,
  handleSIGTERM: false,
  handleSIGHUP: false,
  ignoreDefaultArgs: ["--hide-scrollbars"],
  args: [
    "--disable-gpu",
    "--force-color-profile=srgb",
    "--disable-partial-raster",
    "--disable-skia-runtime-opts",
    "--run-all-compositor-stages-before-draw",
    "--disable-checker-imaging",
    "--disable-threaded-animation",
    "--disable-threaded-scrolling",
  ],
} as const;

/** The date every captured and verified page sees (Date.now, new Date()); timers still run. */
export const FIXED_TIME = "2026-01-15T12:00:00.000Z";

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Fixes a context's clock at FIXED_TIME. Returns "fixed", or why it could not ("not applied: ..."). */
export async function fixClock(context: any): Promise<string> {
  try {
    await context.clock.setFixedTime(new Date(FIXED_TIME));
    return "fixed";
  } catch (error) {
    return `not applied: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`;
  }
}

export const SCREENSHOT_OPTIONS = {
  type: "png",
  animations: "disabled",
  caret: "hide",
  scale: "css",
} as const;

/**
 * Injected into every frame before the app runs. CSS transitions and
 * animations jump straight to their end state, so nothing is laid out,
 * rasterized or measured mid-motion. Only motion changes; every settled style
 * is the app's own. (Web Animations are finished by the screenshot's
 * `animations: "disabled"`.)
 */
export const DETERMINISM_CSS = `*, *::before, *::after {
  transition-duration: 0s !important;
  transition-delay: 0s !important;
  animation-duration: 0s !important;
  animation-delay: 0s !important;
  scroll-behavior: auto !important;
}`;

/**
 * Page function: adds `css` as a constructed stylesheet (document.adoptedStyleSheets). A page CSP does
 * not apply to constructed stylesheets, so this works where an inline <style> is blocked (the Electron
 * path, whose context cannot bypass CSP). Pass to page.evaluate(fn, css).
 */
export function adoptStyleSheet(css: string) {
  const doc = (globalThis as any).document;
  const sheet = new (globalThis as any).CSSStyleSheet();
  sheet.replaceSync(css);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
}

/** Init script body: installs `css` in every frame before app code runs. Pass to context.addInitScript(fn, css). */
export function installStyleInitScript(css: string) {
  const doc = (globalThis as any).document;
  const install = () => {
    const style = doc.createElement("style");
    style.setAttribute("data-screenshot-harness", "");
    style.textContent = css;
    (doc.head ?? doc.documentElement).appendChild(style);
  };
  if (doc.documentElement) install();
  else doc.addEventListener("DOMContentLoaded", install, { once: true });
}

// -- capture ------------------------------------------------------------------

export type { Box, Theme };

// CaptureResult stays a TypeScript type: it uses the type Buffer, which has no Schema here.
export interface CaptureResult {
  png: Buffer;
  url: string;
  viewport: { width: number; height: number };
  /** Frames shot until two consecutive ones matched. */
  frames: number;
  stable: boolean;
  durationMs: number;
  /** How the theme was applied: "default", "attribute", "storage", "click", "query" or "prefers-color-scheme". */
  themeMethod: string;
  /** Mask selectors and the boxes they covered (CSS px, clipped to the viewport). */
  masks: Array<{ selector: string; boxes: Box[] }>;
  /** Requests the guard blocked that the app should not have made (a port the run did not start, a non-loopback host). */
  blocked: string[];
  /** Blocked requests to the app's own named profile ports the run never bound (a dead kernel URL): expected. */
  expectedBlocked: string[];
  consoleErrors: string[];
  /** Page loads after the first (a Vite reload mid-capture). */
  reloads: number;
  /** "fixed" when the page saw FIXED_TIME, else why not. */
  clock: string;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const DEFAULT_VIEWPORT = CONTEXT_OPTIONS.viewport;

/** Themes a route is captured in: its own list, else light+dark (dark only on a dark-first surface). */
export function routeThemes(app: AppEntry, route: RouteSpec): Theme[] {
  return route.themes ?? (app.theme?.rule === "dark-first" ? ["dark"] : ["light", "dark"]);
}

/** The shot key: `<route>-<theme>`. The route id must be one plain path segment (it names the PNG). */
export function shotKey(route: RouteSpec, theme: Theme): string {
  return `${safeSegment(route.id, "route id")}-${theme}`;
}

function defaultTheme(app: AppEntry): Theme {
  return app.theme?.rule === "dark-first" ? "dark" : "light";
}

// Network stays a TypeScript type: it uses the generic type `ReturnType<typeof trackNetwork>`.
export type Network = ReturnType<typeof trackNetwork>;

/**
 * Tracks in-flight requests so "network quiet" ignores long-lived streams (SSE, websockets).
 *
 * When the main frame commits a new document, the old document's requests are cancelled, and Playwright
 * reports neither requestfinished nor requestfailed for a routed one (every request is routed: the request
 * guard). So the commit of a main-frame document request (the frame now shows its URL) drops every other
 * request in flight; a same-document (hash) navigation drops nothing, even while a document request is pending.
 */
export function trackNetwork(page: any) {
  const inflight = new Set<any>();
  let lastChange = Date.now();
  /** The main frame's document request in flight: the next main-frame commit is a new document. */
  let documentRequest: any = null;
  const ignore = (request: any) => {
    const type = request.resourceType();
    return type === "websocket" || type === "eventsource" || /\/(events|sse|stream)(\?|$)/.test(request.url());
  };
  page.on("request", (request: any) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequest = request;
    if (ignore(request)) return;
    inflight.add(request);
    lastChange = Date.now();
  });
  const done = (request: any) => {
    if (inflight.delete(request)) lastChange = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", (request: any) => {
    if (request === documentRequest) documentRequest = null; // no commit follows
    done(request);
  });
  const withoutHash = (url: string) => url.replace(/#.*$/, "");
  page.on("framenavigated", (frame: any) => {
    // Only the document request's own commit replaces the document: a hash navigation while a document
    // request is pending (it may never answer) commits the old document's URL, so nothing is dropped.
    if (frame !== page.mainFrame() || !documentRequest || withoutHash(frame.url()) !== withoutHash(documentRequest.url())) return;
    const committed = documentRequest;
    documentRequest = null;
    for (const request of inflight) if (request !== committed) inflight.delete(request);
    lastChange = Date.now();
  });
  return {
    quiet(quietMs = 500, timeoutMs = 30_000): Promise<void> {
      return Effect.runPromise(Effect.gen(function* () {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (inflight.size === 0 && Date.now() - lastChange >= quietMs) return;
          yield* step(() => sleep(50));
        }
        const pending = [...inflight].map((request) => request.url()).slice(0, 5);
        return yield* new CaptureStepError({ message: `network did not go quiet within ${timeoutMs} ms; pending: ${pending.join(", ")}` });
      }));
    },
  };
}

/**
 * The bundled faces (Inter 400-700, IBM Plex Mono 400-600). Loading every declared one explicitly means
 * "fonts ready" never depends on which faces the visible text happened to request first.
 */
const BUNDLED_FACES = [
  "400 16px Inter",
  "500 16px Inter",
  "600 16px Inter",
  "700 16px Inter",
  '400 16px "IBM Plex Mono"',
  '500 16px "IBM Plex Mono"',
  '600 16px "IBM Plex Mono"',
];

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Fonts settled and visible images decoded, in every frame (15 s cap per frame, never a hang). */
async function waitForAssets(page: any) {
  for (const frame of page.frames().filter((f: any) => !f.isDetached())) {
    // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
    await frame
      .evaluate(async (faces: string[]) => {
        const doc = (globalThis as any).document;
        // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
        const settle = async () => {
          const declared = new Set(Array.from(doc.fonts as Iterable<any>).map((face: any) => face.family.replace(/["']/g, "")));
          await Promise.all(
            faces
              .filter((face) => declared.has(face.replace(/^\d+ 16px /, "").replace(/"/g, "")))
              .map((face) => doc.fonts.load(face).catch(() => undefined)),
          );
          await doc.fonts.ready;
          const pending = Array.from(doc.fonts as Iterable<any>).filter((face: any) => face.status === "loading");
          await Promise.all(pending.map((face: any) => face.loaded.catch(() => undefined)));
          const win = globalThis as any;
          const visible = Array.from(doc.images as Iterable<any>).filter((img: any) => {
            const rect = img.getBoundingClientRect();
            return rect.bottom > 0 && rect.top < win.innerHeight && rect.right > 0 && rect.left < win.innerWidth && rect.width > 0;
          });
          // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
          await Promise.all(
            visible.map(async (img: any) => {
              if (!img.complete) {
                await new Promise((resolve) => {
                  img.addEventListener("load", resolve, { once: true });
                  img.addEventListener("error", resolve, { once: true });
                });
              }
              await img.decode().catch(() => undefined);
            }),
          );
        };
        await Promise.race([settle(), new Promise((resolve) => setTimeout(resolve, 15_000))]);
      }, BUNDLED_FACES)
      .catch(() => undefined); // a frame that navigated away mid-check
  }
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Two animation frames, or 5 s (a page with requestAnimationFrame throttled never ticks). */
async function nextFrames(page: any, count = 2) {
  await page.evaluate(
    (n: number) =>
      new Promise<void>((resolve) => {
        const raf = (globalThis as any).requestAnimationFrame;
        const tick = (left: number) => (left <= 0 ? resolve() : raf(() => tick(left - 1)));
        tick(n);
        setTimeout(resolve, 5_000);
      }),
    count,
  );
}

/** Overall cap on one capture; the context is closed when it fires, which ends any pending step. */
export const CAPTURE_DEADLINE_MS = 180_000;

/** Error from captureRoute. `blocked` holds what the guard blocked before the failure. */
/** A capture step that failed: a step with no target, a network that never went quiet, a theme check. */
class CaptureStepError extends Data.TaggedError("CaptureStepError")<{ readonly message: string; readonly cause?: unknown }> {}

/** One Playwright step: a rejection fails with CaptureStepError, which keeps the original's message and the original as its cause. */
const step = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, CaptureStepError> =>
  Effect.tryPromise({
    try: async () => evaluate(),
    catch: (cause) => (cause instanceof CaptureStepError ? cause : new CaptureStepError({ message: cause instanceof Error ? cause.message : String(cause), cause })),
  });

/** A capture failed; `blocked` and `expectedBlocked` hold the requests the run blocked meanwhile. */
export class CaptureError extends Data.TaggedError("CaptureError")<{
  readonly message: string;
  readonly blocked: string[];
  readonly expectedBlocked: string[];
}> {}

function deadline<T>(work: Promise<T>, ms: number, what: string, onTimeout: () => Promise<unknown>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void onTimeout();
      reject(new Error(`${what} did not finish within ${ms} ms`));
    }, ms);
  });
  return Promise.race([work, expired]).finally(() => clearTimeout(timer));
}

export type Step = NonNullable<RouteSpec["steps"]>[number];

function runStep(page: any, action: Step, network: ReturnType<typeof trackNetwork>): Promise<void> {
  return Effect.runPromise(runStepEffect(page, action, network));
}

const runStepEffect = (page: any, action: Step, network: ReturnType<typeof trackNetwork>): Effect.Effect<void, CaptureStepError> =>
  Effect.gen(function* () {
    const need = (): Effect.Effect<string, CaptureStepError> =>
      action.target ? Effect.succeed(action.target) : Effect.fail(new CaptureStepError({ message: `step ${action.action} needs a target: ${JSON.stringify(action)}` }));
    switch (action.action) {
      case "click": {
        const target = yield* need();
        yield* step(() => page.locator(target).click({ timeout: 15_000 }));
        break;
      }
      case "hover": {
        const target = yield* need();
        yield* step(() => page.locator(target).hover({ timeout: 15_000 }));
        break;
      }
      case "check":
      case "uncheck": {
        // Playwright's setChecked: a no-op when the control is already in that state, else a click that must reach it.
        const target = yield* need();
        yield* step(() => page.locator(target).setChecked(action.action === "check", { timeout: 15_000 }));
        break;
      }
      case "press":
        if (action.target && action.value !== undefined) yield* step(() => page.locator(action.target).press(String(action.value), { timeout: 15_000 }));
        else yield* step(() => page.keyboard.press(String(action.value ?? action.target)));
        break;
      case "scroll":
        if (action.target) {
          yield* step(() =>
            page.locator(action.target).evaluate((element: any, top: number) => {
              element.scrollTop = top;
            }, Number(action.value ?? 0)),
          );
        } else {
          yield* step(() => page.evaluate((top: number) => (globalThis as any).scrollTo(0, top), Number(action.value ?? 0)));
        }
        break;
      case "wait":
        if (action.target) yield* step(() => page.locator(action.target).first().waitFor({ state: "visible", timeout: 30_000 }));
        else yield* step(() => sleep(Number(action.value ?? 0)));
        break;
      default:
        return yield* new CaptureStepError({ message: `unknown step ${JSON.stringify(action)}` });
    }
    yield* step(() => network.quiet());
  });

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/**
 * Runs registry route steps (navigation and view actions only: click, press, hover, scroll, wait, check, uncheck) on a
 * page, waiting for network quiet after each. Locators are strict: a target must match one element.
 * Pass `network` to reuse a tracker attached before the page loaded; otherwise one is attached now.
 */
export async function runSteps(page: any, steps: Step[], opts: { network?: Network } = {}): Promise<void> {
  const network = opts.network ?? trackNetwork(page);
  for (const step of steps) await runStep(page, step, network);
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Boxes of every element a mask selector matches, clipped to the viewport and rounded outward. */
async function maskBoxes(page: any, selectors: string[], viewport: { width: number; height: number }) {
  const out: Array<{ selector: string; boxes: Box[] }> = [];
  for (const selector of selectors) {
    const boxes: Box[] = [];
    for (const handle of await page.locator(selector).all()) {
      const box = await handle.boundingBox().catch(() => null);
      if (!box) continue;
      const x0 = Math.max(0, Math.floor(box.x));
      const y0 = Math.max(0, Math.floor(box.y));
      const x1 = Math.min(viewport.width, Math.ceil(box.x + box.width));
      const y1 = Math.min(viewport.height, Math.ceil(box.y + box.height));
      if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    }
    out.push({ selector, boxes });
  }
  return out;
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Shoots until two consecutive frames 250 ms apart are byte-identical, up to 12 frames. */
async function stableShot(page: any, masks: string[]) {
  const mask = masks.map((selector) => page.locator(selector));
  const shoot = () => page.screenshot({ ...SCREENSHOT_OPTIONS, mask, maskColor: "#FF00FF" }) as Promise<Buffer>;
  let previous = await shoot();
  let frames = 1;
  while (frames < 12) {
    await sleep(250);
    const current = await shoot();
    frames += 1;
    if (current.equals(previous)) return { png: previous, frames, stable: true };
    previous = current;
  }
  return { png: previous, frames, stable: false };
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** Waits, runs the steps, applies post-load theme switches, then takes the stable shot. */
async function settleAndShoot(page: any, network: ReturnType<typeof trackNetwork>, route: RouteSpec, viewport: { width: number; height: number }, afterLoad: () => Promise<void>, verifyTheme: () => Promise<void>) {
  // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
  const waitFor = async () => {
    if (route.waitFor) await page.locator(route.waitFor).first().waitFor({ state: "visible", timeout: 30_000 });
    await network.quiet();
  };
  await network.quiet();
  // route.waitFor is the state to capture. Without steps it is also "the app is ready" for the theme
  // switch; with steps, it is reached by them (each step waits for its own target).
  if (!route.steps?.length) await waitFor();
  await waitForAssets(page);
  await afterLoad();
  for (const step of route.steps ?? []) await runStep(page, step, network);
  if (route.steps?.length) await waitFor();
  // A neutral pointer: steps that click or hover leave it over a control otherwise.
  await page.mouse.move(0, 0);
  await network.quiet();
  await waitForAssets(page);
  await sleep(400);
  await nextFrames(page);
  await verifyTheme();
  const shot = await stableShot(page, route.masks ?? []);
  const masks = await maskBoxes(page, route.masks ?? [], viewport);
  return { ...shot, masks };
}

interface ThemePlan {
  method: string;
  url: (url: string) => string;
  init?: { storage: Record<string, string> };
  afterLoad: (page: any, network: Network) => Promise<void>;
  verify: (page: any) => Promise<void>;
}

/**
 * How to put the app in `theme`. Only the non-default theme is switched; the default is left as the app
 * boots, except light on an entry with a lightSwitch (lightSeed), which every light shot writes.
 */
export function themePlan(app: AppEntry, theme: Theme, route?: Pick<RouteSpec, "skipLightSteps">): ThemePlan {
  // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
  const none: ThemePlan = { method: "default", url: (url) => url, afterLoad: async () => undefined, verify: async () => undefined };
  const light = theme === "light" ? lightSeed(app) : undefined;
  if (light) return { ...none, method: "storage", init: { storage: { [light.key]: light.value } } };
  const toLight = theme === "light" ? lightSteps(app, route) : undefined;
  if (toLight) {
    // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
    return {
      ...none,
      method: "steps",
      afterLoad: async (page, network) => {
        for (const step of toLight) await runStep(page, step, network);
      },
    };
  }
  if (theme === defaultTheme(app)) return none;
  const sw = app.verify?.darkSwitch;
  if (!sw) return { ...none, method: "prefers-color-scheme" };
  if (theme !== "dark") return { ...none, method: "prefers-color-scheme" }; // darkSwitch only knows how to reach dark
  switch (sw.kind) {
    case "attribute": {
      const target = sw.target ?? "html";
      const set = (page: any) =>
        page.locator(target).first().evaluate((element: any, value: string) => element.setAttribute("data-theme", value), theme);
      return {
        ...none,
        method: "attribute",
        afterLoad: set,
        verify: (page) =>
          Effect.runPromise(Effect.gen(function* () {
            const actual = yield* step<string | null>(() => page.locator(target).first().getAttribute("data-theme"));
            if (actual !== theme) return yield* new CaptureStepError({ message: `theme check failed: ${target}[data-theme]=${actual}, expected ${theme}` });
          })),
      };
    }
    case "storage":
      return { ...none, method: "storage", init: { storage: { [sw.key]: sw.value } } };
    case "click":
      return { ...none, method: "click", afterLoad: (page) => page.locator(sw.selector).click({ timeout: 15_000 }) };
    case "steps":
      // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
      return {
        ...none,
        method: "steps",
        afterLoad: async (page, network) => {
          for (const step of sw.steps) await runStep(page, step, network);
        },
      };
    case "query":
      return {
        ...none,
        method: "query",
        url: (raw) => {
          const url = new URL(raw);
          url.searchParams.set(sw.param, sw.value);
          return url.href;
        },
      };
  }
}

/**
 * The registry steps a theme switch runs after the page loads, as use:app runs them one by one through its
 * safety rules: verify.lightSteps for light (themePlan method "steps"), a click or steps darkSwitch for
 * dark; empty for every other plan.
 */
export function switchSteps(app: AppEntry, theme: Theme, route?: Pick<RouteSpec, "skipLightSteps">): Step[] {
  const plan = themePlan(app, theme, route);
  if (plan.method !== "click" && plan.method !== "steps") return [];
  if (theme === "light") return lightSteps(app, route) ?? [];
  const sw = app.verify?.darkSwitch;
  return sw?.kind === "click" ? [{ action: "click", target: sw.selector }] : sw?.kind === "steps" ? sw.steps : [];
}

function storageInitScript(entries: Record<string, string>) {
  try {
    for (const [key, value] of Object.entries(entries)) (globalThis as any).localStorage.setItem(key, value);
  } catch {
    // opaque-origin frames have no storage
  }
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/** One route in one theme. Browser and static apps: a fresh guarded context. Electron: the app's first window. */
export async function captureRoute(browser: any, running: RunningApp, route: RouteSpec, theme: Theme): Promise<CaptureResult> {
  const started = Date.now();
  const viewport = route.viewport ?? DEFAULT_VIEWPORT;
  const plan = themePlan(running.app, theme, route);
  const consoleErrors: string[] = [];
  const watch = (page: any) => {
    page.on("console", (message: any) => {
      if (message.type() === "error") consoleErrors.push(message.text().slice(0, 300));
    });
    page.on("pageerror", (error: any) => consoleErrors.push(`pageerror: ${String(error?.message ?? error).slice(0, 300)}`));
  };

  if (running.electron) {
    const before = running.blocked?.().length ?? 0;
    const blockedSince = () => splitBlocked(running, (running.blocked?.() ?? []).slice(before));
    return Effect.runPromise(
      Effect.tryPromise({
        try: () => deadline(captureElectron(), CAPTURE_DEADLINE_MS, `capture of ${route.id} (${theme})`, async () => undefined),
        catch: (error) => {
          const { unexpected, expected } = blockedSince();
          return new CaptureError({ message: error instanceof Error ? error.message : String(error), blocked: unexpected, expectedBlocked: expected });
        },
      }),
    );
  }

  // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
  async function captureElectron(): Promise<CaptureResult> {
    const before = running.blocked?.().length ?? 0;
    const { page, url } = await electronPage(running, route);
    await page.setViewportSize(viewport);
    // A fresh start for every shot: the shot's color scheme, the fixed clock, empty storage (plus the
    // theme's storage switch), the route's URL, then a reload. The previous shot's theme never leaks in.
    await page.emulateMedia({ colorScheme: theme });
    const clock = await fixClock(running.electron!.app.context());
    await page.evaluate(resetElectronState, { url, storage: plan.init?.storage ?? {} });
    await page.reload({ waitUntil: "load" });
    await page.evaluate(adoptStyleSheet, DETERMINISM_CSS);
    watch(page);
    const network = trackNetwork(page);
    const shot = await settleAndShoot(page, network, route, viewport, () => plan.afterLoad(page, network), () => plan.verify(page));
    const { unexpected, expected } = splitBlocked(running, (running.blocked?.() ?? []).slice(before));
    return {
      ...shot,
      url: page.url(),
      viewport,
      durationMs: Date.now() - started,
      themeMethod: plan.method,
      blocked: unexpected,
      expectedBlocked: expected,
      consoleErrors: [...new Set(consoleErrors)],
      reloads: 0,
      clock,
    };
  }

  let context: any;
  let blocked: () => string[] = () => [];
  const shot = Effect.gen(function* () {
    if (!running.baseUrl) return yield* new CaptureStepError({ message: `${running.app.id}: no baseUrl to capture` });
    const guarded = yield* step(() => guardedContext(browser, running, { colorScheme: theme, viewport }));
    context = guarded.context;
    blocked = guarded.blocked;
    return yield* Effect.tryPromise({
      try: () => deadline(captureInContext(), CAPTURE_DEADLINE_MS, `capture of ${route.id} (${theme})`, () => guarded.context.close().catch(() => undefined)),
      catch: (error) => {
        const { unexpected, expected } = splitBlocked(running, guarded.blocked());
        return new CaptureError({ message: error instanceof Error ? error.message : String(error), blocked: unexpected, expectedBlocked: expected });
      },
    }).pipe(Effect.ensuring(Effect.ignore(step(() => guarded.context.close().catch(() => undefined)))));
  });
  return Effect.runPromise(shot);

  // Stays an async callback: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
  async function captureInContext(): Promise<CaptureResult> {
    if (plan.init) await context.addInitScript(storageInitScript, plan.init.storage);
    const clock = await fixClock(context);
    const page = await context.newPage();
    watch(page);
    const network = trackNetwork(page);
    let loads = 0;
    page.on("load", () => {
      loads += 1;
    });
    const url = plan.url(`${running.baseUrl}${route.path || "/"}`);
    await page.goto(url, { waitUntil: "load", timeout: 60_000 });
    const shot = await settleAndShoot(page, network, route, viewport, () => plan.afterLoad(page, network), () => plan.verify(page));
    const { unexpected, expected } = splitBlocked(running, blocked());
    return {
      ...shot,
      url,
      viewport,
      durationMs: Date.now() - started,
      themeMethod: plan.method,
      blocked: unexpected,
      expectedBlocked: expected,
      consoleErrors: [...new Set(consoleErrors)],
      reloads: Math.max(0, loads - 1),
      clock,
    };
  }
}

/** Page function: empties both storages, applies `storage`, and points the document at `url` (null: stay). */
function resetElectronState({ url, storage }: { url: string | null; storage: Record<string, string> }) {
  const win = globalThis as any;
  try {
    win.localStorage.clear();
    win.sessionStorage.clear();
    for (const [key, value] of Object.entries(storage)) win.localStorage.setItem(key, value);
  } catch {
    // opaque-origin documents have no storage
  }
  if (url && win.location.href !== url) win.history.replaceState(null, "", url);
}

/** Electron: the first window's URL (without its hash) when the run's first shot began. Every shot of the first window starts there. */
const electronHome = new WeakMap<RunningApp, string>();

/**
 * Electron: the window whose title or URL contains route.path, and the URL the shot loads it at.
 * "", "/" or "main" is the first window at its launch URL; "#x" is the first window at that hash.
 * Another window keeps its URL (null).
 */
function electronPage(running: RunningApp, route: RouteSpec): Promise<{ page: any; url: string | null }> {
  return Effect.runPromise(Effect.gen(function* () {
  const first = yield* step<any>(() => running.electron!.window());
  if (!electronHome.has(running)) electronHome.set(running, String(first.url()).split("#")[0]!);
  const home = electronHome.get(running)!;
  const wanted = route.path;
  if (!wanted || wanted === "/" || wanted === "main") return { page: first, url: home };
  if (wanted.startsWith("#")) return { page: first, url: `${home}${wanted}` };
  for (const page of running.electron!.app.windows()) {
    const title = yield* step<string>(() => page.title().catch(() => ""));
    if (title.includes(wanted) || page.url().includes(wanted)) return { page, url: null };
  }
  return yield* new CaptureStepError({ message: `${running.app.id}: no electron window matches route ${route.id} (${wanted})` });
  }));
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
/**
 * Loads each distinct route URL once, so Vite transforms and dependency pre-bundling settle before capture.
 * Returns what the guard blocked meanwhile.
 */
export async function warmUp(browser: any, running: RunningApp, routes: RouteSpec[]): Promise<{ blocked: string[]; expectedBlocked: string[] }> {
  if (running.electron || !running.baseUrl) return { blocked: [], expectedBlocked: [] };
  const { context, blocked } = await guardedContext(browser, running);
  try {
    const page = await context.newPage();
    const network = trackNetwork(page);
    for (const path of [...new Set(routes.map((route) => route.path || "/"))]) {
      await page.goto(`${running.baseUrl}${path}`, { waitUntil: "load", timeout: 120_000 });
      await network.quiet(1500, 120_000);
      await waitForAssets(page);
    }
  } finally {
    await context.close();
  }
  const { unexpected, expected } = splitBlocked(running, blocked());
  return { blocked: unexpected, expectedBlocked: expected };
}
