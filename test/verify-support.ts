/**
 * Shared fixtures for the verify:apps tests: the fixture pages, the web fonts they load, the
 * Playwright root, and a complete registry entry (it passes validateLoadedRegistry) whose probes cover
 * page, panel, text, border and font.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CORE_NODE_MODULES, playwrightUnavailable } from "../scripts/lib/playwright.ts";
import { type AppEntry, DESIGN_SYSTEM_ROOT, type VerifySpec } from "../scripts/lib/registry.ts";
import { fontSourceJudge } from "../scripts/lib/verify/font-source.ts";
import type { FontSourceJudge } from "../scripts/lib/verify/fonts.ts";
import { Effect, Data } from "effect";

/** A failure of verify-support.ts: the message names what went wrong. */
class VerifySupportError extends Data.TaggedError("VerifySupportError")<{ readonly message: string }> {}

export const FIXTURES = join(import.meta.dir, "fixtures/verify");
/** Playwright and the fonts resolve from the mirror, like every rollout tool. */
export const MIRROR = process.env.DS_MIRROR ?? "/Users/Ford/workspace-ds";
export const FONT_FILES = ["Inter-Regular.woff2", "IBMPlexMono-Regular.woff2"] as const;

/** Where Inter and IBM Plex Mono woff2 files live: the package once it ships them, else text-measure in the mirror. */
export const FONT_DIR = [
  join(DESIGN_SYSTEM_ROOT, "fonts"),
  join(DESIGN_SYSTEM_ROOT, "css/fonts"),
  join(MIRROR, "codecaine/core/canvas/packages/text-measure/fonts"),
].find((dir) => FONT_FILES.every((file) => existsSync(join(dir, file))));

/** Why the browser tests cannot run here, or null. */
export const browserSkip: string | null =
  playwrightUnavailable(MIRROR) ?? (FONT_DIR ? null : `no ${FONT_FILES.join(" / ")} in the package or the mirror's text-measure`);
if (browserSkip) console.warn(`skipping the verify:apps browser tests: ${browserSkip}`);

/** Give the fixture's own Core directory access to the mirror's Playwright install. */
export function linkFixtureModules(root: string): void {
  const modules = join(root, CORE_NODE_MODULES);
  mkdirSync(dirname(modules), { recursive: true });
  symlinkSync(join(MIRROR, CORE_NODE_MODULES), modules);
}

export const PROBES: VerifySpec["probes"] = [
  { selector: "body", property: "background-color", token: "color.surface.page" },
  { selector: ".panel", property: "background-color", token: "color.surface.panel" },
  { selector: "body", property: "color", token: "color.text.body" },
  { selector: ".panel", property: "border-top-color", token: "color.border.default" },
  { selector: "body", property: "font-family", token: "font.family.sans" },
];

export const FIXTURE_VERIFY: VerifySpec = {
  probes: PROBES,
  darkSwitch: { kind: "attribute" },
  sidebar: { storageKey: "fixture.sidebar" },
};

/** Serves the fixture pages, the build's tokens.css and the fonts. */
export function fixtureResponse(pathname: string): Response {
  if (pathname === "/tokens.css") return new Response(readFileSync(join(DESIGN_SYSTEM_ROOT, "dist/css/tokens.css")), { headers: { "content-type": "text/css" } });
  if (pathname.startsWith("/fonts/") && FONT_DIR) return new Response(Bun.file(join(FONT_DIR, pathname.slice("/fonts/".length))), { headers: { "content-type": "font/woff2" } });
  const page = join(FIXTURES, pathname.slice(1));
  if (pathname.endsWith(".html") && existsSync(page)) return new Response(Bun.file(page), { headers: { "content-type": "text/html" } });
  return new Response("not found", { status: 404 });
}

/** The font judge for pages fixtureResponse serves: /fonts/<file> is FONT_DIR/<file>, the package's fonts/. */
export function fixtureFontSource(): FontSourceJudge {
  return fontSourceJudge({
    packageDirs: [dirname(FONT_DIR!)],
    buildFontsDir: join(DESIGN_SYSTEM_ROOT, "fonts"),
    buildFontsCss: join(DESIGN_SYSTEM_ROOT, "css/fonts.css"),
    copyDirs: [],
    diskPath: (url) => {
      const { pathname } = new URL(url);
      return pathname.startsWith("/fonts/") ? join(FONT_DIR!, pathname.slice("/fonts/".length)) : null;
    },
  });
}

const REQUIRED = { required: true } as const;
const NOT_HERE = { required: false, reason: "not part of this fixture" } as const;

/**
 * A complete registry entry for a fixture app: a page the test serves itself (run mode none, the
 * runtime gates n/a). Tests override what they exercise; runnableFixtureApp makes it startable.
 */
export function fixtureApp(overrides: Partial<AppEntry> = {}): AppEntry {
  return {
    id: "verify-fixture",
    name: "verify fixture",
    wave: 1,
    kind: "app",
    repo: "app",
    root: "app",
    scan: { paths: ["app"], exclude: [] },
    stack: { summary: "verify:apps test fixture", tailwind: "none", packageManager: "bun" },
    consume: { via: "relative-import", detail: "app/tokens.css" },
    entryStylesheet: null,
    theme: { rule: "light-dark" },
    literalFloor: 0,
    allowlist: null,
    shell: true,
    folderStandard: false,
    passes: { "1": REQUIRED, "2": NOT_HERE, "3": NOT_HERE },
    checks: { resolution: REQUIRED, wiring: REQUIRED, literals: REQUIRED, names: REQUIRED, shell: NOT_HERE, structure: NOT_HERE },
    gates: { lint: REQUIRED, verify: NOT_HERE, snapshot: NOT_HERE, pixelDiff: NOT_HERE, tests: NOT_HERE },
    run: { mode: "none", reason: "a fixture page the test serves itself" },
    commands: { cwd: "app" },
    tests: { safe: [] },
    routes: [{ id: "home", path: "/" }],
    verify: FIXTURE_VERIFY,
    exceptions: [],
    ...overrides,
  } as AppEntry;
}

/**
 * A workspace root under `parent` with the stand-in server (fixtures/verify/serve.ts) serving the good
 * page at app/, wired like a consume.via copy app: byte copies of the package's tokens.css, css/fonts.css
 * and font files, with the page loading the fonts through the copied fonts.css (decision 20).
 */
export function makeFixtureRoot(parent: string): string {
  return Effect.runSync(Effect.gen(function* () {
    const root = mkdtempSync(join(parent, "root-"));
    const app = join(root, "app");
    mkdirSync(join(app, "fonts"), { recursive: true });
    mkdirSync(join(app, "css"));
    cpSync(join(FIXTURES, "serve.ts"), join(app, "serve.ts"));
    const good = readFileSync(join(FIXTURES, "good.html"), "utf8");
    const page = good.replace(/^\s*@font-face[^\n]*\n/gm, "").replace('<link rel="stylesheet" href="/tokens.css" />', '<link rel="stylesheet" href="/css/fonts.css" />\n    <link rel="stylesheet" href="/tokens.css" />');
    if (/@font-face/.test(page) || !page.includes("/css/fonts.css")) return yield* new VerifySupportError({ message: "makeFixtureRoot: good.html no longer has the inline @font-face lines and tokens link it rewrites" });
    writeFileSync(join(app, "index.html"), page);
    writeFileSync(join(app, "tokens.css"), readFileSync(join(DESIGN_SYSTEM_ROOT, "dist/css/tokens.css")));
    copyFileSync(join(DESIGN_SYSTEM_ROOT, "css/fonts.css"), join(app, "css/fonts.css"));
    for (const file of FONT_FILES) copyFileSync(join(FONT_DIR!, file), join(app, "fonts", file));
    return root;
  }));
}

/** A registry entry the real runner can start from a makeFixtureRoot root. */
export function runnableFixtureApp(ports: Record<string, number>, path = "/"): AppEntry {
  return fixtureApp({
    // The fixture's own dark-mode button, reached through registry steps.
    verify: { ...FIXTURE_VERIFY, darkSwitch: { kind: "steps", steps: [{ action: "click", target: ".theme-toggle" }] } },
    routes: [{ id: "home", path }],
    gates: { ...fixtureApp().gates, verify: REQUIRED },
    run: { mode: "browser", cwd: "app", start: "bun serve.ts", readyPattern: "Local:\\s+(http://127\\.0\\.0\\.1:\\d+/?)" },
    runProfile: {
      env: { NO_COLOR: "1", FIXTURE_PORT: "{port:ui}" },
      unsetEnv: [],
      tempHome: true,
      fixtures: [],
      flags: [],
      ports,
      proof: { status: "proven", method: "test fixture", date: "2026-10-05" },
    },
  });
}
