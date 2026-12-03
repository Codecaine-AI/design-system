/**
 * Runs the checks for each app and builds the lint report.
 *
 * Which checks run: `--pass n` selects the checks whose pass is at most n (1: resolution,
 * wiring, literals, names; 2: + shell; 3: + structure); without `--pass`, all six.
 * The registry's `checks` decides each one: n/a reports the registry's reason, required
 * runs. A required check that finds nothing to check in the app data (resolution for a
 * host-css app, shell for `shell: false`) fails with "registry requires <check> but …":
 * the registry and the app disagree, and only the registry may mark a check n/a.
 * A check that throws becomes one violation, so one broken app does not stop the others.
 */

import { dirname, relative, resolve } from "node:path";
import type { AppEntry, CheckId, Registry } from "../registry";
import { resolvePath, resolveStaticServeRoot } from "../registry";
import type { DesignSystemBuild } from "./design-system";
import { buildLoadGraph, type LoadGraph } from "./loads";
import { buildModuleGraph, clearModuleCaches, type ModuleGraph } from "./modules";
import { checkLiterals, hardTotal } from "./literals";
import { checkNames } from "./names";
import { checkResolution } from "./resolution";
import { checkShell } from "./shell";
import { checkStructure } from "./structure";
import { clearPresetThemeKeyCache } from "./tailwind-config";
import type { AppContext, AppResult, Check, CheckResult, LintReport, PassNumber } from "./types";
import { CHECK_ORDER, PACKAGE_NAME, PASS_OF } from "./types";
import { checkWiring } from "./wiring";
import { clearCaches, collectSources, findPackageDir, isInside, realpathOrNull, runLiteralScan, scanSetup, toPosix, type LiteralScan, type SourceFile } from "./workspace";
import { Data, Effect } from "effect";

const CHECKS: Record<CheckId, Check> = {
  resolution: checkResolution,
  wiring: checkWiring,
  literals: checkLiterals,
  names: checkNames,
  shell: checkShell,
  structure: checkStructure,
};

// LintOptions stays a TypeScript type: it uses the imported type Registry.
interface LintOptions {
  /** The workspace tree to check. */
  root: string;
  registry: Registry;
  /** Directory of apps.json (allowlist paths resolve against it). */
  registryDir: string;
  ds: DesignSystemBuild;
  pass: PassNumber | null;
  /** App ids; empty means every app in the registry. */
  apps: string[];
}

function lazy<T>(make: () => T): () => T {
  let done = false;
  let value: T;
  return () => {
    if (!done) {
      value = make();
      done = true;
    }
    return value;
  };
}

/** A lint run that cannot start: an app id apps.json does not list. */
class LintRunError extends Data.TaggedError("LintRunError")<{ readonly message: string }> {}

/** Real path of the design-system package an app root resolves; null when none. */
function designSystemOf(appRoot: string): string | null {
  const found = findPackageDir(PACKAGE_NAME, appRoot);
  return found ? realpathOrNull(found) : null;
}

function makeContext(app: AppEntry, opts: { root: string; registryDir: string; ds: DesignSystemBuild }): AppContext {
  const root = opts.root;
  const rel = (abs: string) => {
    const p = isInside(abs, root) ? abs : realpathOrNull(abs);
    return p && isInside(p, root) ? toPosix(relative(root, p)) || "." : abs;
  };
  const setup = lazy(() => scanSetup(app, root));
  const sources = lazy<SourceFile[]>(() => collectSources(setup(), rel));
  const loads = lazy<LoadGraph>(() =>
    buildLoadGraph(app.entryStylesheet ? resolvePath(root, app.entryStylesheet) : null, {
      serveRoot: resolveStaticServeRoot(root, app),
      designSystem: designSystemOf(resolvePath(root, app.root)),
    }),
  );
  const literalScan = lazy<LiteralScan>(() => runLiteralScan(setup()));
  const modules = lazy<ModuleGraph>(() =>
    buildModuleGraph({
      entry: app.entryStylesheet ? resolvePath(root, app.entryStylesheet) : null,
      serveRoot: resolveStaticServeRoot(root, app),
      appRoot: resolvePath(root, app.root),
      root,
    }),
  );
  return {
    app,
    root,
    appRoot: resolvePath(root, app.root),
    registryDir: opts.registryDir,
    ds: opts.ds,
    rel,
    sources,
    loads,
    modules,
    literalScan,
  };
}

function lintApp(app: AppEntry, opts: Omit<LintOptions, "registry" | "apps">): AppResult {
  const ctx = makeContext(app, opts);
  const selected = CHECK_ORDER.filter((c) => opts.pass === null || PASS_OF[c] <= opts.pass);
  const checks: CheckResult[] = selected.map((id) => {
    const req = app.checks?.[id];
    if (req && !req.required) return { id, status: "n/a", reason: req.reason, violations: [], warnings: [] };
    try {
      const out = CHECKS[id](ctx);
      if (out.na) {
        const message = `registry requires ${id} but ${out.na}; mark checks.${id} n/a with that reason in apps.json, or fix the app`;
        return { id, status: "fail", violations: [{ file: app.root ?? app.id, line: 0, message }], warnings: out.warnings };
      }
      const status = out.violations.length ? "fail" : out.warnings.length ? "warn" : "pass";
      return { id, status, violations: out.violations, warnings: out.warnings };
    } catch (err) {
      const e = err as Error;
      process.stderr.write(`lint:apps: ${app.id} ${id} crashed: ${e.stack ?? e.message}\n`);
      const message = `check crashed: ${String(e.message ?? e).split("\n")[0]}`;
      return { id, status: "fail", violations: [{ file: app.root ?? app.id, line: 0, message }], warnings: [] };
    }
  });
  let hard: number | null = null;
  try {
    hard = hardTotal(ctx);
  } catch {
    hard = null;
  }
  return { id: app.id, ok: checks.every((c) => c.status !== "fail"), checks, literals: { hard, floor: app.literalFloor } };
}

/** The apps.json entry `id`, or a LintRunError. */
const registryApp = (registry: LintOptions["registry"], id: string) => {
  const app = registry.apps.find((a) => a.id === id);
  return app ? Effect.succeed(app) : Effect.fail(new LintRunError({ message: `apps.json: no app "${id}"` }));
};

export function lintApps(opts: LintOptions): LintReport {
  clearCaches();
  clearModuleCaches();
  clearPresetThemeKeyCache();
  const ids = opts.apps.length ? opts.apps : opts.registry.apps.map((a) => a.id);
  const apps = Effect.runSync(
    Effect.forEach(ids, (id) => Effect.map(registryApp(opts.registry, id), (app) => lintApp(app, opts))),
  );
  return {
    root: opts.root,
    pass: opts.pass,
    designSystem: { commit: opts.ds.commit, dirty: opts.ds.dirty, tokensCssSha256: opts.ds.tokensCssSha256 },
    apps,
  };
}

/** Text output: one line per violation (`<app> <check> <file>:<line> <message>`), warnings marked, then one summary line per app. */
export function formatText(report: LintReport): string {
  const lines: string[] = [];
  for (const a of report.apps) {
    for (const c of a.checks) {
      for (const v of c.violations) lines.push(`${a.id} ${c.id} ${v.file}:${v.line} ${v.message}`);
      for (const w of c.warnings) lines.push(`${a.id} ${c.id} ${w.file}:${w.line} warning: ${w.message}`);
    }
  }
  for (const a of report.apps) {
    const parts = a.checks.map((c) => {
      if (c.status === "n/a") return `${c.id} n/a (${c.reason})`;
      if (c.status === "fail") return `${c.id} FAIL ${c.violations.length}`;
      if (c.status === "warn") return `${c.id} warn ${c.warnings.length}`;
      return `${c.id} pass`;
    });
    const lit = a.literals.hard === null ? "literals ?" : `hard literals ${a.literals.hard}/${a.literals.floor}`;
    lines.push(`${a.id}: ${a.ok ? "ok" : "FAIL"}${report.pass ? ` (pass ${report.pass})` : ""}; ${parts.join("; ")}; ${lit}`);
  }
  return lines.join("\n");
}

export const exitCode = (report: LintReport) => (report.apps.every((a) => a.ok) ? 0 : 1);

export const registryDirOf = (registryPath: string) => dirname(resolve(registryPath));
