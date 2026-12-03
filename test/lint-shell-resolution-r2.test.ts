/**
 * Round-2 fixes to the shell and resolution checks (scripts/lib/lint/shell.ts, resolution.ts):
 * - N11: shell parts a module passes into the shell's slots count; a static-only app
 *   (run.mode none) must render its shell, not only import it.
 * - N14: a vendored tgz and its installed copy match the build in every file the app loads
 *   (plus the fonts when fonts.css loads); a copied app's every copied file matches too.
 * - N1: a design-system load from a file outside the package is a violation.
 * Shell fixtures: test/fixtures/lint/workspace/apps/r2h-*. The vendored and copied apps
 * (apps/r2r-*) are built here from this checkout's real build files.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { loadDesignSystem, type DesignSystemBuild } from "../scripts/lib/lint/design-system";
import type { Finding } from "../scripts/lib/lint/types";
import type { AppEntry } from "../scripts/lib/registry";
import { appEntry, checkEntry, materialize, STALE_SUFFIX, type Workspace } from "./lint-support";
import { PKG } from "./support";

let ws: Workspace;
let ds: DesignSystemBuild;

const PACKAGE = "@codecaine-ai/design-system";
const FONT_FILES = readdirSync(join(PKG, "fonts")).sort();
/** What a vendored app whose entry loads fonts.css, tokens.css and layout.css ships. */
const SHIPPED = ["dist/css/tokens.css", "css/fonts.css", "css/layout.css", ...FONT_FILES.map((f) => `fonts/${f}`)];
const FAKE_PACKAGE_JSON = JSON.stringify({
  name: PACKAGE,
  exports: { "./fonts.css": "./css/fonts.css", "./tokens.css": "./dist/css/tokens.css", "./layout.css": "./css/layout.css" },
});

const build = (member: string) => readFileSync(join(PKG, member));
const stale = (member: string) => Buffer.concat([build(member), Buffer.from(STALE_SUFFIX)]);
const short = (data: Buffer) => createHash("sha256").update(data).digest("hex").slice(0, 12);

const write = (path: string, data: string | Buffer) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
};

/** The shipped files with some replaced (a Buffer) or left out (null). */
function shipped(edits: Record<string, Buffer | null> = {}): Map<string, Buffer> {
  const files = new Map(SHIPPED.map((m) => [m, build(m)] as const));
  for (const [m, data] of Object.entries(edits)) {
    if (data === null) files.delete(m);
    else files.set(m, data);
  }
  return files;
}

/** apps/<name>: a vendor-tgz app whose src/index.css loads fonts.css, tokens.css and layout.css. */
function vendoredApp(name: string, edits: { tgz?: Record<string, Buffer | null>; installed?: Record<string, Buffer | null> } = {}) {
  const dir = join(ws.root, "apps", name);
  write(join(dir, "package.json"), JSON.stringify({ name, private: true, dependencies: { [PACKAGE]: "file:vendor/design-system.tgz" } }, null, 2));
  write(join(dir, "src/index.css"), `@import "${PACKAGE}/fonts.css";\n@import "${PACKAGE}/tokens.css";\n@import "${PACKAGE}/layout.css";\n`);
  const staging = join(ws.root, `.pack-${name}`);
  write(join(staging, "package/package.json"), FAKE_PACKAGE_JSON);
  for (const [m, data] of shipped(edits.tgz)) write(join(staging, "package", m), data);
  mkdirSync(join(dir, "vendor"), { recursive: true });
  const tar = Bun.spawnSync(["tar", "-czf", join(dir, "vendor/design-system.tgz"), "-C", staging, "package"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  if (tar.exitCode !== 0) throw new Error(`tar failed: ${tar.stderr.toString()}`);
  rmSync(staging, { recursive: true, force: true });
  const installed = join(dir, "node_modules", PACKAGE);
  write(join(installed, "package.json"), FAKE_PACKAGE_JSON);
  for (const [m, data] of shipped(edits.installed)) write(join(installed, m), data);
}

/** apps/<name>: a consume.via copy app with ds/<copies> and the fonts beside them in fonts/. */
function copiedApp(name: string, copies: Record<string, Buffer>, fonts: Map<string, Buffer> = new Map()) {
  const dir = join(ws.root, "apps", name);
  for (const [file, data] of Object.entries(copies)) write(join(dir, "ds", file), data);
  for (const [file, data] of fonts) write(join(dir, "fonts", file), data);
  write(join(dir, "src/index.css"), Object.keys(copies).map((f) => `@import "../ds/${f}";\n`).join(""));
}

const fontsOnly = (edits: Record<string, Buffer | null> = {}) =>
  new Map([...shipped(edits)].filter(([m]) => m.startsWith("fonts/")).map(([m, data]) => [m.slice("fonts/".length), data] as const));

beforeAll(() => {
  ws = materialize();
  ds = loadDesignSystem();

  // A template copy that App.tsx imports but never renders.
  const unrendered = join(ws.root, "apps/r2h-template-unrendered/src");
  cpSync(join(PKG, "templates/react-app-shell/src/_components/AppShell"), join(unrendered, "_components/AppShell"), {
    recursive: true,
    filter: (src) => !/\.(test|spec)\.[jt]sx?$/.test(src),
  });
  write(join(unrendered, "App.tsx"), 'import { AppShell } from "./_components/AppShell";\n\nvoid AppShell;\n\nexport function App() {\n  return <main>no shell</main>;\n}\n');
  write(join(unrendered, "main.tsx"), 'import { createRoot } from "react-dom/client";\nimport { App } from "./App";\n\ncreateRoot(document.getElementById("root")!).render(<App />);\n');

  vendoredApp("r2r-vendored");
  vendoredApp("r2r-tgz-stale-layout", { tgz: { "css/layout.css": stale("css/layout.css") } });
  vendoredApp("r2r-tgz-no-layout", { tgz: { "css/layout.css": null } });
  vendoredApp("r2r-installed-stale-font", { installed: { "fonts/Inter-Regular.woff2": stale("fonts/Inter-Regular.woff2") } });

  copiedApp("r2r-copied-ok", { "fonts.css": build("css/fonts.css"), "tokens.css": build("dist/css/tokens.css"), "layout.css": build("css/layout.css") }, fontsOnly());
  copiedApp("r2r-copied-stale-layout", { "tokens.css": build("dist/css/tokens.css"), "layout.css": stale("css/layout.css") });
  copiedApp(
    "r2r-copied-stale-font",
    { "fonts.css": build("css/fonts.css"), "tokens.css": build("dist/css/tokens.css") },
    fontsOnly({ "fonts/Inter-Bold.woff2": stale("fonts/Inter-Bold.woff2"), "fonts/IBMPlexMono-Medium.woff2": null }),
  );

  // The package an app installs as @codecaine-ai/design-system is another package (an npm alias).
  const alias = join(ws.root, "apps/r2r-alias");
  write(join(alias, "package.json"), JSON.stringify({ name: "r2r-alias", private: true, dependencies: { [PACKAGE]: "workspace:*" } }, null, 2));
  write(join(alias, "node_modules", PACKAGE, "package.json"), JSON.stringify({ name: "@acme/design-system-fork", exports: { "./tokens.css": "./dist/css/tokens.css" } }));
  write(join(alias, "node_modules", PACKAGE, "dist/css/tokens.css"), build("dist/css/tokens.css"));
  write(join(alias, "src/index.css"), `@import "${PACKAGE}/tokens.css";\n`);
});
afterAll(() => ws?.cleanup());

const at = (file: string, line: number, message: string) => ({ file, line, message: expect.stringContaining(message) });
/** The findings are exactly these, in any order. */
function expectExactly(findings: Finding[], expected: Array<ReturnType<typeof at>>) {
  expect(findings).toHaveLength(expected.length);
  for (const e of expected) expect(findings).toContainEqual(e);
}

const RUNNABLE: AppEntry["run"] = { mode: "static", staticDir: "dist" } as AppEntry["run"];

describe("shell: composition and rendering (N11)", () => {
  const FORMS = "apps/r2h-forms";
  const forms = (entry: string, extra: Partial<AppEntry> = {}) =>
    checkEntry(ws, ds, appEntry({ id: `forms-${entry}`, root: FORMS, entryStylesheet: `${FORMS}/src/${entry}.tsx`, ...extra }), "shell");

  test.each([
    { fixture: "templated", ext: "tsx", classes: '"ds-shell-icon-button ds-sidebar-toggle"', replacement: '"ds-shell-icon-button"' },
    { fixture: "templated-effect", ext: "ts", classes: "ds-shell-icon-button ds-sidebar-toggle", replacement: "ds-shell-icon-button" },
  ])("a logging call cannot replace the sidebar toggle class in $fixture", ({ fixture, ext, classes, replacement }) => {
    const root = `apps/${fixture}-logged-toggle`;
    cpSync(join(ws.root, "apps", fixture), join(ws.root, root), { recursive: true });
    const toggle = join(ws.root, root, `src/_components/AppShell/_components/Sidebar/_components/SidebarToggle/index.${ext}`);
    const source = readFileSync(toggle, "utf8").replace(classes, replacement);
    write(toggle, source + '\nconst logger = { class: (name: string) => console.log(name) };\nlogger.class("ds-sidebar-toggle");\n');
    const result = checkEntry(ws, ds, appEntry({ id: `${fixture}-logged-toggle`, root, entryStylesheet: `${root}/src/main.${ext}` }), "shell");
    expect(result.status).toBe("fail");
    expect(result.violations).toContainEqual(at(
      `${root}/src/_components/AppShell/index.${ext}`, 0, "no longer renders .ds-sidebar-toggle",
    ));
  });

  test("a local BrowserHost.mount that logs an imported shell does not render it", () => {
    const root = "apps/r2h-logged-mount";
    cpSync(join(ws.root, "apps/templated"), join(ws.root, root), { recursive: true });
    write(join(ws.root, root, "src/main.tsx"), [
      'import { AppShell } from "./_components/AppShell";',
      'const BrowserHost = { mount: (component: unknown, _props: object) => console.log(component) };',
      'BrowserHost.mount(AppShell, {});',
      'export function App() { return null; }',
    ].join("\n"));
    const result = checkEntry(ws, ds, appEntry({ id: "r2h-logged-mount", root }), "shell");
    expect(result.status).toBe("fail");
    expect(result.violations).toContainEqual(at(`${root}/src/main.tsx`, 1, "imports AppShell"));
  });

  test.each([
    {
      variant: "type-only-logger",
      source: [
        'import type { Html } from "@effect/ui/html";',
        'const h = { div: () => ({ class: (name: string) => console.log(name) }) };',
        'h.div().class("ds-sidebar-toggle");',
      ],
    },
    {
      variant: "shadowed-view-builder",
      source: [
        'import { Html } from "@effect/ui/html";',
        'const logger = () => ({ div: () => ({ class: (name: string) => console.log(name) }) });',
        'export const Report = Html.component({ name: "Report" }).make({',
        '  view: (h) => h.div([logger()].map((h = logger()) => h.div().class("ds-sidebar-toggle"))),',
        '});',
      ],
    },
  ])("a logger cannot replace the React sidebar toggle: $variant", ({ variant, source }) => {
    const root = `apps/r2h-${variant}`;
    cpSync(join(ws.root, "apps/templated"), join(ws.root, root), { recursive: true });
    const toggle = join(ws.root, root, "src/_components/AppShell/_components/Sidebar/_components/SidebarToggle/index.tsx");
    const markup = readFileSync(toggle, "utf8").replace('"ds-shell-icon-button ds-sidebar-toggle"', '"ds-shell-icon-button"');
    write(toggle, [markup, ...source].join("\n"));
    const result = checkEntry(ws, ds, appEntry({ id: `r2h-${variant}`, root }), "shell");
    expect(result.status).toBe("fail");
    expect(result.violations).toContainEqual(at(
      `${root}/src/_components/AppShell/index.tsx`, 0, "no longer renders .ds-sidebar-toggle",
    ));
  });

  test.each(["unreferenced", "imported"])("an %s Effect preview cannot supply a React sidebar toggle", (previewMode) => {
    const root = `apps/r2h-react-with-${previewMode}-effect-preview`;
    cpSync(join(ws.root, "apps/templated"), join(ws.root, root), { recursive: true });
    const src = join(ws.root, root, "src");
    const toggle = join(src, "_components/AppShell/_components/Sidebar/_components/SidebarToggle/index.tsx");
    write(toggle, readFileSync(toggle, "utf8").replace('"ds-shell-icon-button ds-sidebar-toggle"', '"ds-shell-icon-button"'));
    write(join(src, "_components/AppShell/Preview.ts"), [
      'import { Html } from "@effect/ui/html";',
      'export const Preview = Html.component({ name: "Preview" }).make({',
      '  view: (html) => html.button.class("ds-sidebar-toggle").children("Preview"),',
      '});',
    ].join("\n"));
    if (previewMode === "imported") {
      const index = join(src, "_components/AppShell/index.tsx");
      write(index, 'import "./Preview";\n' + readFileSync(index, "utf8"));
    }
    const result = checkEntry(ws, ds, appEntry({ id: `r2h-react-${previewMode}-preview`, root }), "shell");
    expect(result.status).toBe("fail");
    expect(result.violations).toContainEqual(at(
      `${root}/src/_components/AppShell/index.tsx`, 0, "no longer renders .ds-sidebar-toggle",
    ));
  });

  test.each([
    { variant: "direct", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "renamed", parameter: "html", mounted: "App", launch: true, detached: false, status: "pass" },
    { variant: "empty-export", parameter: "h", mounted: "Empty", launch: true, detached: false, status: "fail" },
    { variant: "unused-mount", parameter: "h", mounted: "AppShell", launch: false, detached: false, status: "fail" },
    { variant: "assigned-mount", parameter: "h", mounted: "AppShell", launch: false, detached: false, status: "fail" },
    { variant: "provided-mount", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "detached-shell", parameter: "h", mounted: "App", launch: true, detached: true, status: "fail" },
    { variant: "uncalled-start", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "fail" },
    { variant: "called-start", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "called-import", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "immediate-start", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "unrun-effect", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "fail" },
    { variant: "run-effect", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "imported-react-toggle", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "fail" },
    { variant: "unmounted-react-shell", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "fail" },
    { variant: "conditional-devtools", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    { variant: "returned-start", parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "pass" },
    ...[
      ["dev-only-view", "fail"], ["shell-in-both-branches", "pass"], ["shell-helper", "pass"],
      ["dev-only-helper", "fail"], ["helper-falls-through", "fail"], ["conditional-component", "fail"],
      ["optional-shell-child", "fail"], ["conditional-shell-class", "fail"],
    ].map(([variant, status]) => ({ variant, parameter: "h", mounted: "App", launch: true, detached: false, status })),
    ...[
      "dev-only", "else-only", "ternary", "and", "or", "nullish", "switch", "try", "catch", "loop",
      "event", "timer", "then", "conditional-start", "conditional-body", "conditional-effect", "conditional-launch", "early-return",
    ].map((variant) => ({ variant, parameter: "h", mounted: "AppShell", launch: true, detached: false, status: "fail" })),
  ])("Effect shell rendering through BrowserHost: $variant", ({ variant, parameter, mounted, launch, detached, status }) => {
    const root = `apps/r2h-effect-${variant}`;
    const src = join(ws.root, root, "src");
    const mount = `Host.mount(${mounted}, {}, document.body)`;
    const reactPreview = variant === "imported-react-toggle" || variant === "unmounted-react-shell";
    const launched = `const app = ${mount}.pipe(Layer.provide(Layer.empty));\nLayer.launch(app).pipe(Effect.runFork);`;
    const run = `Effect.runFork(Layer.launch(${mount}))`;
    const dev = "import.meta.env.DEV";
    const program = `const program = Effect.gen(function* () { yield* Layer.launch(${mount}); });`;
    const entry = {
      "uncalled-start": `function start() { ${launched} }`,
      "called-start": `function start() { ${launched} }\nstart();`,
      "immediate-start": `(function () { ${launched} })();`,
      "called-import": `export function start() { ${launched} }`,
      "unrun-effect": `const program = Effect.gen(function* () { yield* Layer.launch(${mount}); });`,
      "run-effect": `const program = Effect.gen(function* () { yield* Layer.launch(${mount}); });\nEffect.runFork(program);`,
      "provided-mount": `const app = ${mount};\nLayer.launch(Layer.empty.pipe(Layer.provide(app))).pipe(Effect.runFork);`,
      "assigned-mount": `const app = ${mount};`,
      "dev-only": `if (${dev})\n  ${run};\nelse renderFallback();`,
      "else-only": `if (${dev}) renderFallback(); else { ${run}; }`,
      ternary: `${dev} ? renderFallback() : (${run});`,
      and: `${dev} &&\n  ${run};`,
      or: `${dev} || ${run};`,
      nullish: `${dev} ?? ${run};`,
      switch: `switch (${dev}) { case true: ${run}; break; }`,
      try: `try { ${run}; } catch { renderFallback(); }`,
      catch: `try { renderFallback(); } catch (error) { ${run}; }`,
      loop: `while (${dev}) { ${run}; break; }`,
      event: `document.addEventListener("DOMContentLoaded", () => { ${run}; });`,
      timer: `setTimeout(() => ${run}, 0);`,
      then: `Promise.resolve().then(() => ${run});`,
      "conditional-start": `function start() { ${launched} }\nif (${dev}) start();`,
      "conditional-body": `function start() { if (${dev}) { ${launched} } }\nstart();`,
      "conditional-effect": `${program}\nif (${dev}) Effect.runFork(program);`,
      "conditional-launch": `const app = ${mount};\nif (${dev}) Layer.launch(app).pipe(Effect.runFork);`,
      "early-return": `function start() { if (${dev}) return; ${launched} }\nstart();`,
      "returned-start": `function start() { return ${mount}; }\nEffect.runFork(Layer.launch(start()));`,
      "conditional-devtools": [
        `const devtools = ${dev} ? (await import("@effect/ui-devtools")).DevTools.layer({}) : Layer.empty;`,
        `const app = ${mount}.pipe(Layer.provide(devtools));`,
        "Layer.launch(app).pipe(Effect.runFork);",
      ].join("\n"),
    }[variant] ?? (launch ? launched : mount);
    const hostFile = variant === "called-import" ? "start.ts" : "main.ts";
    write(join(src, hostFile), [
      'import { BrowserHost as Host } from "@effect/ui/html";',
      'import { Effect, Layer } from "effect";',
      mounted === "App" ? 'import { App } from "./App";' : `import { ${mounted} } from "./AppShell";`,
      entry,
    ].join("\n"));
    if (hostFile === "start.ts") write(join(src, "main.ts"), 'import { start as boot } from "./start";\nboot();');
    write(join(src, "AppShell.ts"), [
      'import { Html } from "@effect/ui/html";',
      reactPreview ? 'import "./Preview";' : '',
      'export const Empty = {};',
      'const Definition = Html.component({ name: "Shell" });',
      'export const AppShell = Definition.make({',
      `  view: (${parameter}) => ${parameter}.div(`,
      reactPreview
        ? `    ${parameter}.aside(${parameter}.button("Toggle")).class("ds-sidebar"),`
        : `    ${parameter}.aside(${parameter}.button("Toggle").class("ds-sidebar-toggle")).class("ds-sidebar"),`,
      `    ${parameter}.div(${parameter}.header("Title").class("ds-topbar"), ${parameter}.main("Page").class("ds-main")).class("ds-workspace"),`,
      '  ).class("ds-shell"),',
      '});',
    ].join("\n"));
    if (reactPreview) {
      const classes = variant === "unmounted-react-shell"
        ? "ds-shell ds-sidebar ds-sidebar-toggle ds-workspace ds-topbar ds-main" : "ds-sidebar-toggle";
      write(join(src, "Preview.tsx"), `export const Preview = () => <button className="${classes}">Preview</button>;`);
    }
    if (mounted === "App") {
      const shell = `AppShell(${parameter}, {})`;
      const fallback = 'h.div("Fallback")';
      const helperBody = {
        "shell-helper": `if (${dev}) return ${shell}; return ${shell};`,
        "dev-only-helper": `if (${dev}) return ${shell}; return ${fallback};`,
        "helper-falls-through": `if (${dev}) return ${shell};`,
      }[variant];
      if (helperBody) write(join(src, "renderShell.ts"), [
        'import { AppShell } from "./AppShell";',
        `export function renderShell(h) { ${helperBody} }`,
      ].join("\n"));
      const view = {
        "dev-only-view": `(${parameter}) => ${dev} ? ${shell} : ${fallback}`,
        "shell-in-both-branches": `(${parameter}) => ${dev} ? ${shell} : (${shell})`,
        "optional-shell-child": `(${parameter}) => h.div.children(${dev} && ${shell})`,
        "conditional-shell-class": `(${parameter}) => h.div.class(${dev} && "ds-shell").children(
          h.aside(h.button("Toggle").class("ds-sidebar-toggle")).class("ds-sidebar"),
          h.div(h.header("Title").class("ds-topbar"), h.main("Page").class("ds-main")).class("ds-workspace"),
        )`,
      }[variant] ?? (helperBody ? `(${parameter}) => renderShell(${parameter})`
        : detached ? '(h) => h.div("Empty")' : `(${parameter}) => ${parameter}.div.children(${shell})`);
      write(join(src, "App.ts"), [
        'import { Html } from "@effect/ui/html";',
        'import { AppShell } from "./AppShell";',
        helperBody ? 'import { renderShell } from "./renderShell";' : '',
        detached ? 'declare const h: unknown;\nAppShell(h, {});' : '',
        variant === "conditional-component" ? 'const Mounted = Html.component({ name: "App" }).make({' : 'export const App = Html.component({ name: "App" }).make({',
        `  view: ${view},`,
        '});',
        variant === "conditional-component" ? `export const App = ${dev} ? Mounted : AppShell;` : '',
      ].join("\n"));
    }
    const config = variant === "unmounted-react-shell" ? { run: RUNNABLE } : {};
    const result = checkEntry(ws, ds, appEntry({ id: `r2h-effect-${variant}`, root, entryStylesheet: `${root}/src/main.ts`, ...config }), "shell");
    expect(result.status).toBe(status);
    if (variant === "unmounted-react-shell") {
      expect(result.violations).toContainEqual(at(`${root}/src/AppShell.ts`, 2, "but never renders it"));
    } else if (reactPreview) {
      expect(result.violations).toContainEqual(at(`${root}/src/AppShell.ts`, 9, "no .ds-sidebar-toggle"));
    } else if (status === "fail") {
      if (mounted === "App" && !detached) {
        expect(result.violations.some((finding) => finding.message.includes("never renders it"))).toBe(true);
      } else {
        expect(result.violations).toContainEqual(at(
          `${root}/src/${detached ? "App.ts" : "main.ts"}`, detached ? 2 : 3, "but never renders it",
        ));
      }
    } else expect(result.violations).toEqual([]);
  });

  test("parts a module passes into the shell's slots count: App renders <Shell sidebar={<Sidebar />}>", () => {
    expect(checkEntry(ws, ds, appEntry({ id: "r2h-slot", root: "apps/r2h-slot" }), "shell")).toMatchObject({ status: "pass", violations: [] });
  });

  test.each(["named", "default", "namespace", "create", "lazy", "barrel", "barrel2", "script"])(
    "a static-only app that renders its shell passes: %s",
    (entry) => {
      expect(forms(entry)).toMatchObject({ status: "pass", violations: [] });
    },
  );

  test.each([
    ["not-rendered", 2, "imports Shell from apps/r2h-forms/src/_components/Shell/index.tsx but never renders it"],
    ["side-effect", 2, "imports apps/r2h-forms/src/_components/Shell/index.tsx but never renders it"],
    ["in-string", 2, "imports Shell from apps/r2h-forms/src/_components/Shell/index.tsx but never renders it"],
    // `import { type ShellProps }` binds no value: it reads like a side-effect import.
    ["inline-type", 2, "imports apps/r2h-forms/src/_components/Shell/index.tsx but never renders it"],
  ] as const)("a static-only app that imports its shell but never renders it fails: %s", (entry, line, message) => {
    expect(forms(entry).violations).toEqual([at(`${FORMS}/src/${entry}.tsx`, line, message)]);
  });

  test("a barrel that re-exports the shell is followed: an import through it that renders nothing fails", () => {
    expect(forms("barrel-unrendered").violations).toEqual([
      at(`${FORMS}/src/barrel-unrendered.tsx`, 2, "imports Shell from apps/r2h-forms/src/ui/index.ts but never renders it"),
    ]);
  });

  test("an app that runs (run.mode is not none) is checked at runtime: importing the shell is enough here", () => {
    expect(forms("not-rendered", { run: RUNNABLE })).toMatchObject({ status: "pass", violations: [] });
  });

  test("an import type does not reach the shell module at all", () => {
    expect(forms("type-only").violations).toEqual([at(`${FORMS}/src`, 0, "renders no .ds-shell markup")]);
  });

  test("a template copy that App.tsx imports but never renders fails when nothing runs the app", () => {
    const entry = appEntry({ id: "r2h-template-unrendered", root: "apps/r2h-template-unrendered" });
    expect(checkEntry(ws, ds, entry, "shell").violations).toEqual([
      at("apps/r2h-template-unrendered/src/App.tsx", 1, "imports AppShell from apps/r2h-template-unrendered/src/_components/AppShell/index.tsx but never renders it"),
    ]);
    expect(checkEntry(ws, ds, { ...entry, run: RUNNABLE }, "shell")).toMatchObject({ status: "pass", violations: [] });
  });
});

describe("resolution: every shipped file the app loads (N14, N1)", () => {
  const vendored = (id: string) =>
    checkEntry(ws, ds, appEntry({ id, root: `apps/${id}`, consume: { via: "vendor-tgz", detail: "file:vendor/design-system.tgz" }, entryStylesheet: `apps/${id}/src/index.css` }), "resolution");
  const copied = (id: string) =>
    checkEntry(ws, ds, appEntry({ id, root: `apps/${id}`, consume: { via: "copy", detail: "ds/*.css" }, entryStylesheet: `apps/${id}/src/index.css` }), "resolution");

  test("a vendored app that loads fonts.css, tokens.css and layout.css passes when every file matches the build", () => {
    expect(vendored("r2r-vendored")).toMatchObject({ status: "pass", violations: [] });
  });

  test("a stale layout.css in the tgz is one violation naming the member and both hashes", () => {
    expect(vendored("r2r-tgz-stale-layout").violations).toEqual([
      at(
        "apps/r2r-tgz-stale-layout/vendor/design-system.tgz",
        0,
        `css/layout.css in the tgz (sha256 ${short(stale("css/layout.css"))}) differs from the current build (${short(build("css/layout.css"))})`,
      ),
    ]);
  });

  test("a loaded file missing from the tgz is one violation", () => {
    expect(vendored("r2r-tgz-no-layout").violations).toEqual([at("apps/r2r-tgz-no-layout/vendor/design-system.tgz", 0, "the tgz has no package/css/layout.css")]);
  });

  test("a stale font file in the installed copy is one violation (fonts.css is loaded)", () => {
    const font = "fonts/Inter-Regular.woff2";
    expect(vendored("r2r-installed-stale-font").violations).toEqual([
      at(
        `apps/r2r-installed-stale-font/node_modules/${PACKAGE}/${font}`,
        0,
        `${font} in the installed copy (sha256 ${short(stale(font))}) differs from the current build (${short(build(font))})`,
      ),
    ]);
  });

  test("a copied app passes when every copied file and font matches the build", () => {
    expect(copied("r2r-copied-ok")).toMatchObject({ status: "pass", violations: [] });
  });

  test("a stale copied layout.css is a violation", () => {
    expect(copied("r2r-copied-stale-layout").violations).toEqual([
      at(
        "apps/r2r-copied-stale-layout/ds/layout.css",
        0,
        `copied layout.css (sha256 ${short(stale("css/layout.css"))}) differs from the current build's css/layout.css (${short(build("css/layout.css"))})`,
      ),
    ]);
  });

  test("a copied fonts.css checks the font files its url()s point at: a stale one and a missing one", () => {
    const fontsCss = build("css/fonts.css").toString("utf8");
    const urlLine = fontsCss.slice(0, fontsCss.indexOf("../fonts/IBMPlexMono-Medium.woff2")).split("\n").length;
    expectExactly(copied("r2r-copied-stale-font").violations, [
      at(
        "apps/r2r-copied-stale-font/fonts/Inter-Bold.woff2",
        0,
        `copied font Inter-Bold.woff2 (sha256 ${short(stale("fonts/Inter-Bold.woff2"))}) differs from the current build's fonts/Inter-Bold.woff2 (${short(build("fonts/Inter-Bold.woff2"))})`,
      ),
      at("apps/r2r-copied-stale-font/ds/fonts.css", urlLine, "points at ../fonts/IBMPlexMono-Medium.woff2, which does not exist"),
    ]);
  });

  test("a design-system load whose file is not inside a @codecaine-ai/design-system package is a violation", () => {
    const { violations } = checkEntry(ws, ds, appEntry({ id: "r2r-alias", root: "apps/r2r-alias", entryStylesheet: "apps/r2r-alias/src/index.css" }), "resolution");
    expect(violations.filter((v) => v.message.includes("not inside"))).toEqual([
      at(
        "apps/r2r-alias/src/index.css",
        1,
        `${PACKAGE}/tokens.css loads apps/r2r-alias/node_modules/${PACKAGE}/dist/css/tokens.css, which is not inside a ${PACKAGE} package`,
      ),
    ]);
  });
});
