/**
 * Check 5, shell: a shell app renders the design-system app shell.
 *
 * Shell evidence comes from reachable scan-dir files. Legacy markup uses the
 * class contexts in class-context.ts. Effect UI uses the builder classes in
 * each consumed BrowserHost mount's own view tree.
 *
 * Either of these passes (a hand-written AppShell folder passes through the markup):
 * - an `AppShell` copied from the Effect UI or React template: a `_components/AppShell/`
 *   folder in the scan dirs holds every non-test file of the template (by path, not
 *   by bytes; apps may add files), still renders every ds-* class the template
 *   renders, and the entry reaches its index;
 * - `.ds-shell` markup: a reachable file renders ds-shell, and ds-sidebar,
 *   ds-sidebar-toggle, ds-workspace, ds-topbar and ds-main are rendered in its component
 *   subtree (the file and the modules it imports; for a script an HTML page loads, the
 *   page and all its scripts) or in the subtree of a module that renders the file's
 *   component with props or children (slot composition: App renders
 *   `<Shell sidebar={<Sidebar />}>` and imports Sidebar). The best such module counts.
 *   A module that renders the component bare (`<App />` beside `<Panels />`) fills no slot.
 *
 * A static-only app (`run.mode` none: nothing checks its shell at runtime) must also
 * render the shell, not only import it. The file F that renders ds-shell (or the
 * AppShell copy's index) is rendered when it is a root (the entry, an HTML page, a
 * Next.js route file), a page loads it, or a reachable importer renders one of the
 * names it binds from F: `<Name`, `<ns.Name`, `createElement(Name`, `h(Name`,
 * `jsx(Name`, a router's `Component: Name` / `component={Name}`, for default, named and
 * namespace imports and `const Name = lazy(() => import("…"))`. A barrel that re-exports
 * F is followed two levels. A side-effect import renders F only when F has no exports
 * (a script that runs on import). Markup in a function F exports but never calls still
 * counts (a known limit; verify:apps checks rendered shells at runtime).
 * An Effect shell always needs an entry-triggered mount of the actual exported
 * component. Each view return path must contain the shell. Effect builder classes and
 * legacy markup stay separate even when both frameworks share an import graph.
 *
 * An app with `shell: false` has no shell to check (n/a).
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { lexJs } from "../../scan-literals";
import { dsClassesIn } from "./design-system";
import { effectMounts, effectViews, type EffectMount } from "./effect-shell";
import { importersOf, isPageFile, moduleBindings, subtreeOf, type ModuleGraph } from "./modules";
import type { AppContext, CheckOutput, Finding } from "./types";
import { lineAt, lineFinder, readText, realpathOrNull, type SourceFile } from "./workspace";
import { Schema } from "effect"

export const SHELL_CLASSES = ["ds-shell", "ds-sidebar", "ds-sidebar-toggle", "ds-workspace", "ds-topbar", "ds-main"];

const INDEX_FILES = ["index.tsx", "index.jsx", "index.ts", "index.js"];
const HTML_FILE = /\.html?$/i;
/** Barrels followed between a module and the file that renders its component. */
const MAX_BARRELS = 2;

// Rendered stays a TypeScript type: it uses the imported type SourceFile.
interface Rendered {
  source: SourceFile;
  /** Each ds-* class the file renders, at its first offset. */
  classes: Map<string, number>;
}

type RenderedSources = Map<string, Rendered>;

function renderedSources(ctx: AppContext) {
  const graph = ctx.modules();
  const legacy: RenderedSources = new Map();
  const potentialEffect: RenderedSources = new Map();
  let mounts: ReturnType<typeof effectMounts> | undefined;
  const effects: Array<{ sources: RenderedSources; mount: EffectMount }> = [];
  for (const source of ctx.sources()) {
    if (source.kind !== "js" && source.kind !== "html") continue;
    const real = realpathOrNull(source.abs) ?? source.abs;
    if (!graph.reachable.has(real)) continue;
    legacy.set(real, { source, classes: dsClassesIn(source.text, source.kind) });
    if (source.kind !== "js") continue;
    const views = effectViews(source.text);
    if (!views.length) continue;
    potentialEffect.set(real, { source, classes: dsClassesIn(source.text, source.kind, views) });
    mounts ??= effectMounts(graph);
    mounts.forEach((mount, i) => {
      const live = mount.views.get(real);
      if (!live) return;
      const effect = effects[i] ??= { sources: new Map(), mount };
      effect.sources.set(real, { source, classes: dsClassesIn(source.text, source.kind, live) });
    });
  }
  return { legacy, potentialEffect, effects, hasEffectMount: !!mounts?.length };
}

// ---------------------------------------------------------------------------
// Is a file's component rendered?

const RenderInfo = Schema.Struct({
  rendered: Schema.mutableKey(Schema.Boolean),
  /** Modules that render the file's component with props or children: their imports can fill its slots. */
  composers: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** The first import that binds the file (or a barrel of it) without rendering anything from it. */
  unrendered: Schema.mutableKey(Schema.NullOr(Schema.Struct({ file: Schema.mutableKey(Schema.String), index: Schema.mutableKey(Schema.Number), names: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))), from: Schema.mutableKey(Schema.String) })))
})
type RenderInfo = typeof RenderInfo.Type

const escape = (s: string) => s.replace(/\$/g, "\\$");
const CALLS = "(?:createElement|h|jsxs?|jsxDEV|_jsxs?)";

/** Whether `src` renders any of `locals`, and whether it passes one props or children. */
function usesOf(file: string, src: string, locals: string[]): { rendered: boolean; composes: boolean } {
  // A Vue, Svelte or Astro template is markup: search it as written. JS/TS: code only.
  const page = isPageFile(file);
  const { text, inStr } = page ? { text: src, inStr: new Uint8Array(src.length) } : lexJs(src);
  let rendered = false;
  let composes = false;
  for (const local of locals) {
    const name = `${escape(local)}(?:\\.[\\w$]+)*`;
    for (const m of text.matchAll(new RegExp(`<${name}(?=[\\s/>])`, "g"))) {
      if (inStr[m.index!]) continue;
      rendered = true;
      // `<X />` and `<X></X>` pass nothing; an attribute or a child fills a slot.
      const rest = text.slice(m.index! + m[0].length, m.index! + m[0].length + 400).trimStart();
      if (rest.startsWith("/>")) continue;
      if (rest.startsWith(">") && rest.slice(1).trimStart().startsWith("</")) continue;
      composes = true;
    }
    if (page) continue;
    for (const m of text.matchAll(new RegExp(`(?<![\\w$])${CALLS}\\(\\s*${name}\\s*(?=[,)])`, "g"))) {
      if (inStr[m.index!]) continue;
      rendered = true;
      const rest = text.slice(m.index! + m[0].length, m.index! + m[0].length + 80);
      if (!/^(?:\)|,\s*(?:null|undefined|\{\s*\})\s*\))/.test(rest)) composes = true;
    }
    const routed = new RegExp(`(?<![\\w$])(?:Component|component)\\s*:\\s*${escape(local)}(?![\\w$])|(?<![\\w$])component\\s*=\\s*\\{\\s*${escape(local)}\\s*\\}`);
    for (const m of text.matchAll(new RegExp(routed.source, "g"))) if (!inStr[m.index!]) rendered = true;
  }
  return { rendered, composes };
}

/** True when a JS/TS module exports nothing: importing it runs it for its effects. */
function hasExports(src: string): boolean {
  const { text, inStr } = lexJs(src);
  for (const m of text.matchAll(/(?<![\w$.])(?:export\b|module\.exports\b|exports\.)/g)) if (!inStr[m.index!]) return true;
  return false;
}

function renderInfo(graph: ModuleGraph, file: string, active: (file: string) => boolean = () => true): RenderInfo {
  const info: RenderInfo = { rendered: false, composers: [], unrendered: null };
  if (graph.roots.includes(file)) {
    info.rendered = true;
    return info;
  }
  const runsOnImport = !isPageFile(file) && !hasExports(readText(file) ?? "");
  const seen = new Set<string>();
  /** `target` is `file` or a barrel of it; `wanted` is the target's exports that carry `file`'s ("*" for all). */
  const visit = (target: string, wanted: "*" | Set<string>, depth: number) => {
    for (const importer of importersOf(graph, target)) {
      const key = `${importer}\0${target}`;
      if (seen.has(key) || !graph.reachable.has(importer)) continue;
      seen.add(key);
      if (HTML_FILE.test(importer)) {
        if (active(importer)) info.rendered = true; // a page runs the scripts it loads
        continue;
      }
      const src = readText(importer) ?? "";
      const specs = graph.resolved.get(importer);
      const bindings = moduleBindings(importer, src).filter((b) => specs?.get(b.spec) === target);
      if (!bindings.length) {
        if (active(importer)) info.rendered = true; // a module form this check does not read (require, bare dynamic import)
        continue;
      }
      for (const b of bindings) {
        if (b.routed) {
          if (active(importer)) info.rendered = true;
          continue;
        }
        if (b.reexports) {
          const passed: "*" | Set<string> =
            b.reexports === "*"
              ? wanted
              : new Set(b.reexports.filter((p) => wanted === "*" || p.imported === "*" || wanted.has(p.imported)).map((p) => p.exported));
          if (passed === "*" || passed.size) {
            if (depth >= MAX_BARRELS) {
              if (active(importer)) info.rendered = true;
            } else visit(importer, passed, depth + 1);
          }
          if (!b.names.length) continue; // `export … from`: binds nothing locally
        }
        const names = b.names.filter((n) => wanted === "*" || n.imported === "*" || wanted.has(n.imported));
        if (b.names.length && !names.length) continue; // binds other exports of a barrel
        const use = names.length ? usesOf(importer, src, names.map((n) => n.local)) : { rendered: depth === 0 && runsOnImport, composes: false };
        if (use.rendered && active(importer)) {
          info.rendered = true;
          if (use.composes && !info.composers.includes(importer)) info.composers.push(importer);
        } else if (!b.reexports && !info.unrendered) {
          info.unrendered = { file: importer, index: b.index, names: names.map((n) => n.local), from: target };
        }
      }
    }
  };
  visit(file, "*", 0);
  return info;
}

/** The first component name a module exports, for the message. */
function componentName(src: string): string {
  return src.match(/export\s+(?:default\s+)?(?:function|class|const|let)\s+([A-Z][\w$]*)/)?.[1] ?? "Shell";
}

function renderViolation(ctx: AppContext, file: string, info: RenderInfo, why = "run.mode is none, so nothing checks the shell at runtime"): Finding {
  const u = info.unrendered;
  if (!u) {
    const name = componentName(readText(file) ?? "");
    return { file: ctx.rel(file), line: 0, message: `renders the shell, but no reachable file renders it; render <${name}> in a reachable file. ${why}` };
  }
  const what = u.names.length ? `${u.names.join(", ")} from ${ctx.rel(u.from)}` : ctx.rel(u.from);
  const name = u.names.length ? u.names[0] : componentName(readText(file) ?? "");
  const via = u.from !== file ? ` (${ctx.rel(u.from)} re-exports the shell in ${ctx.rel(file)})` : "";
  return {
    file: ctx.rel(u.file),
    line: lineAt(readText(u.file) ?? "", u.index),
    message: `imports ${what} but never renders it; render <${name}> in a reachable file${via}. ${why}`,
  };
}

// ---------------------------------------------------------------------------

function classesFrom(sources: RenderedSources, files: Iterable<string>): Set<string> {
  const classes = new Set<string>();
  for (const file of files) for (const c of sources.get(file)?.classes.keys() ?? []) classes.add(c);
  return classes;
}

function checkCopy(
  ctx: AppContext, dir: string, entryRel: string,
  sources: ReturnType<typeof renderedSources>, renderOf: (f: string) => RenderInfo,
): Finding[] {
  const index = INDEX_FILES.map((f) => realpathOrNull(join(dir, f))).find((p) => p !== null);
  const effect = index?.endsWith("/index.ts") && effectViews(readText(index) ?? "").length > 0;
  const template = effect ? ctx.ds.templates.effect : ctx.ds.templates.react;
  const violations: Finding[] = [];
  const dirRel = ctx.rel(dir);
  for (const f of template.files) {
    if (!existsSync(join(dir, f))) violations.push({ file: dirRel, line: 0, message: `AppShell copy is missing ${f} from ${template.path}` });
  }
  if (!index || !ctx.modules().reachable.has(index)) {
    violations.push({ file: dirRel, line: 0, message: `AppShell copy is not imported by any file reachable from the entry (${entryRel}); render it from App.tsx or a RouterShell` });
    return violations;
  }

  const candidates = effect
    ? sources.effects.filter(({ mount }) => mount.shellIn(index)).map(({ sources }) => sources)
    : [sources.legacy];
  if (!candidates.length) {
    return [...violations, renderViolation(ctx, index, renderOf(index), "No entry mount returns this shell on every path.")];
  }

  const expected = [...template.classes].sort();
  const realDir = realpathOrNull(dir) ?? dir;
  const missing = candidates.map((candidate) => {
    const classes = classesFrom(candidate, [...candidate.keys()].filter((f) => f.startsWith(realDir + "/")));
    return expected.filter((c) => !classes.has(c));
  }).sort((a, b) => a.length - b.length)[0]!;
  for (const c of missing) {
    violations.push({ file: `${dirRel}/${template.index}`, line: 0, message: `AppShell copy no longer renders .${c} (the template does)` });
  }
  if (!effect && (ctx.app.run?.mode === "none" || sources.hasEffectMount)) {
    const info = renderOf(index);
    const why = sources.hasEffectMount ? "The legacy shell must be rendered from the entry." : undefined;
    if (!info.rendered) violations.push(renderViolation(ctx, index, info, why));
  }
  return violations;
}

export function checkShell(ctx: AppContext): CheckOutput {
  const { app } = ctx;
  if (!app.shell) return { violations: [], warnings: [], na: `${app.id} is not a shell app (shell: false in apps.json)` };

  const graph = ctx.modules();
  const entryRel = app.entryStylesheet ?? app.root;
  if (!graph.entryExists) {
    return { violations: [{ file: entryRel, line: 0, message: "entry not found: cannot tell which files the app renders" }], warnings: [] };
  }
  const rendered = renderedSources(ctx);
  const mixedMounts = rendered.hasEffectMount;
  const legacyNeedsRender = app.run?.mode === "none" || mixedMounts;
  const infos = new Map<string, RenderInfo>();
  const visiting = new Set<string>();
  const renderOf = (file: string): RenderInfo => {
    const known = infos.get(file);
    if (known) return known;
    visiting.add(file);
    const active = mixedMounts ? (importer: string) => !visiting.has(importer) && renderOf(importer).rendered : undefined;
    const info = renderInfo(graph, file, active);
    visiting.delete(file);
    infos.set(file, info);
    return info;
  };

  // Route 1: an AppShell copied from the template.
  const copyDirs = new Set<string>();
  for (const s of ctx.sources()) {
    const m = s.abs.match(/^(.*\/_components\/AppShell)\//);
    if (m) copyDirs.add(m[1]!);
  }
  const copies = [...copyDirs].map((d) => checkCopy(ctx, d, entryRel, rendered, renderOf)).sort((a, b) => a.length - b.length);
  if (copies.length && !copies[0]!.length) return { violations: [], warnings: [] };

  // Route 2: .ds-shell markup with its parts in its subtree or in that of a module that fills its slots.
  let best: { root: Rendered; missing: string[] } | null = null;
  let unrendered: Finding | null = null;
  for (const [real, r] of rendered.legacy) {
    if (!r.classes.has("ds-shell")) continue;
    const info = renderOf(real);
    const missing = [real, ...info.composers].map((start) => {
      const have = classesFrom(rendered.legacy, subtreeOf(graph, start));
      return SHELL_CLASSES.slice(1).filter((c) => !have.has(c));
    }).sort((a, b) => a.length - b.length)[0]!;
    if (!missing.length) {
      if (!legacyNeedsRender || info.rendered) return { violations: [], warnings: [] };
      unrendered ??= renderViolation(ctx, real, info, mixedMounts ? "The legacy shell must be rendered from the entry." : undefined);
    } else if (!best || missing.length < best.missing.length) best = { root: r, missing };
  }

  for (const [real, r] of rendered.potentialEffect) {
    if (!r.classes.has("ds-shell")) continue;
    const mounts = rendered.effects.filter(({ mount }) => mount.roots.has(real));
    if (!mounts.length) {
      unrendered ??= renderViolation(ctx, real, renderOf(real), "No entry mount returns this shell on every path.");
      continue;
    }
    for (const { sources } of mounts) {
      const have = classesFrom(sources, sources.keys());
      const missing = SHELL_CLASSES.slice(1).filter((c) => !have.has(c));
      if (!missing.length) return { violations: [], warnings: [] };
      if (!best || missing.length < best.missing.length) best = { root: r, missing };
    }
  }

  // Neither route passes: an AppShell folder is judged as a template copy, else the markup.
  if (copies.length) return { violations: copies[0]!, warnings: [] };
  if (unrendered) return { violations: [unrendered], warnings: [] };
  if (best) {
    const { source, classes } = best.root;
    const line = lineFinder(source.text)(classes.get("ds-shell")!);
    return {
      violations: best.missing.map((c) => ({
        file: source.rel,
        line,
        message: `the .ds-shell markup has no .${c} in its file or the modules it imports, nor in those of a module that renders it with props or children`,
      })),
      warnings: [],
    };
  }
  const where = app.scan?.paths?.[0] ?? app.root;
  const how = graph.roots.length ? `in a file reachable from ${entryRel}` : `(no module entry found from ${entryRel})`;
  return {
    violations: [{ file: where, line: 0, message: `renders no .ds-shell markup ${how} and has no AppShell copied from templates/react-app-shell` }],
    warnings: [],
  };
}
