/**
 * The current design-system build the linter compares apps against: the checkout
 * the script runs from (DESIGN_SYSTEM_ROOT). Its generated CSS defines the valid
 * --ds-* names, dist/json/tokens.json the valid JS token paths, and
 * the Effect UI and React templates the AppShell structure. A dist/ that differs from what
 * tokens/ builds today (build.ts staleFiles) is refused: the linter would compare
 * apps against names and hashes that are not current.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { SYSTEM_BIN, SYSTEM_PATH } from "../system-bin";
import { staleFiles } from "../../build";
import { DESIGN_SYSTEM_ROOT } from "../registry";
import { lexJs, type FileKind } from "../../scan-literals";
import { classContexts, ClassContexts } from "./class-context";
import { effectViews, type EffectView } from "./effect-shell";
import { isDir, isFile, toPosix } from "./workspace";
import { Schema, Effect, Data } from "effect"

/** A failure of design-system.ts: the message names what went wrong. */
class DesignSystemError extends Data.TaggedError("DesignSystemError")<{ readonly message: string }> {}

export const TokenGroup = Schema.Literals(["base", "light", "dark"])
export type TokenGroup = typeof TokenGroup.Type

// DesignSystemBuild stays a TypeScript type: it uses the generic type `Set<string>`.
export interface DesignSystemBuild {
  dir: string;
  commit: string;
  dirty: boolean;
  tokensCssSha256: string;
  /** Every --ds-* custom property declared in the generated CSS (dist/**\/*.css) and css/*.css. */
  definedNames: Set<string>;
  /** Dotted token paths by group (base, light, dark), from dist/json/tokens.json. */
  groups: Record<TokenGroup, Set<string>>;
  /** Every leaf path in any group. */
  paths: Set<string>;
  /** Every leaf path and every ancestor of one ("color", "color.surface"). */
  prefixes: Set<string>;
  /** dist/json/tokens.json. */
  tree: Record<TokenGroup, any>;
  templates: { react: ShellTemplate; effect: ShellTemplate };
}

export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** sha256 of a file, or null when it cannot be read. */
export function fileSha256(path: string): string | null {
  try {
    return sha256(readFileSync(path));
  } catch {
    return null;
  }
}

function walk(dir: string, out: string[] = []): string[] {
  if (!isDir(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

const DECLARED_NAME = /(?<![\w-])(--ds-[A-Za-z0-9_-]+)\s*:/g;

function git(dir: string, args: string[]): string | null {
  const r = spawnSync(SYSTEM_BIN.git, ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, PATH: SYSTEM_PATH } });
  return r.status === 0 ? r.stdout.trim() : null;
}

interface ShellTemplate {
  path: string;
  index: string;
  files: string[];
  classes: Set<string>;
}

const REACT_APPSHELL = "templates/react-app-shell/src/_components/AppShell";
const EFFECT_APPSHELL = "templates/effect-app-shell/src/_components/AppShell";
const TEST_FILE = /\.(test|spec)\.[a-z0-9]+$/i;
/** A ds-* class token: not a CSS selector (.ds-x), a custom property (--ds-x) or a fragment (#ds-x). */
export const DS_CLASS = /(?<![\w.#-])ds-[a-z0-9]+(?:-[a-z0-9]+)*(?![\w-])/g;

/** The ds-* classes in one framework's rendered class contexts. */
export function dsClassesIn(src: string, kind: FileKind, views?: Iterable<EffectView>): Map<string, number> {
  const effect = kind === "js" ? (views ?? effectViews(src)) : [];
  const builderClasses = new ClassContexts([...effect].flatMap((view) => views === undefined ? view.builderArguments : view.classArguments));
  const legacy = views === undefined ? classContexts(src, kind) : undefined;
  const quoted = legacy ? undefined : lexJs(src).inStr;
  const found = new Map<string, number>();
  for (const m of src.matchAll(DS_CLASS)) {
    const builder = builderClasses.has(m.index);
    const rendered = legacy ? legacy.has(m.index) && !builder : builder && quoted?.[m.index];
    if (rendered && !found.has(m[0])) found.set(m[0], m.index);
  }
  return found;
}

/** Read the non-test files and rendered classes that make up a template copy. */
function loadShellTemplate(dir: string, path: string, index: string): ShellTemplate {
  const templateDir = join(dir, path);
  const files: string[] = [];
  const classes = new Set<string>();
  for (const f of walk(templateDir)) {
    const rel = toPosix(relative(templateDir, f));
    if (TEST_FILE.test(rel)) continue;
    files.push(rel);
    if (/\.[jt]sx?$/.test(f)) {
      const source = readFileSync(f, "utf8");
      const views = path === EFFECT_APPSHELL ? effectViews(source) : undefined;
      for (const c of dsClassesIn(source, "js", views).keys()) classes.add(c);
    }
  }
  files.sort();
  return { path, index, files, classes };
}

export function loadDesignSystem(dir: string = DESIGN_SYSTEM_ROOT): DesignSystemBuild {
  return Effect.runSync(Effect.gen(function* () {
    const tokensCss = join(dir, "dist/css/tokens.css");
    const tokensSha = fileSha256(tokensCss);
    if (!tokensSha) return yield* new DesignSystemError({ message: `no build at ${tokensCss}: run \`bun run build\` in ${dir}` });
    // Names and hashes are compared against dist/, so dist/ must be what tokens/ builds today.
    const stale = staleFiles(dir);
    if (stale.length) {
      const shown = stale.slice(0, 5).join(", ") + (stale.length > 5 ? `, and ${stale.length - 5} more` : "");
      return yield* new DesignSystemError({ message: `the build in ${dir} is stale (${shown}): run \`bun run build\` there` });
    }

    const definedNames = new Set<string>();
    for (const f of [...walk(join(dir, "dist")), ...walk(join(dir, "css"))]) {
      if (!f.endsWith(".css")) continue;
      for (const m of readFileSync(f, "utf8").matchAll(DECLARED_NAME)) definedNames.add(m[1]!);
    }

    const tree = JSON.parse(readFileSync(join(dir, "dist/json/tokens.json"), "utf8")) as Record<TokenGroup, any>;
    const groups: Record<TokenGroup, Set<string>> = { base: new Set(), light: new Set(), dark: new Set() };
    const paths = new Set<string>();
    const prefixes = new Set<string>();
    const flatten = (node: any, path: string[], group: TokenGroup) => {
      if (node === null || typeof node !== "object") {
        const p = path.join(".");
        groups[group].add(p);
        paths.add(p);
        for (let i = 1; i <= path.length; i++) prefixes.add(path.slice(0, i).join("."));
        return;
      }
      for (const [k, v] of Object.entries(node)) flatten(v, [...path, k], group);
    };
    for (const g of ["base", "light", "dark"] as const) flatten(tree[g] ?? {}, [], g);

    const status = git(dir, ["status", "--porcelain"]);
    return {
      dir,
      commit: git(dir, ["rev-parse", "HEAD"]) ?? "unknown",
      dirty: status === null ? false : status.length > 0,
      tokensCssSha256: tokensSha,
      definedNames,
      groups,
      paths,
      prefixes,
      tree,
      templates: {
        react: loadShellTemplate(dir, REACT_APPSHELL, "index.tsx"),
        effect: loadShellTemplate(dir, EFFECT_APPSHELL, "index.ts"),
      },
    };
  }));
}

/** Generated file of the build, by package-relative path; null when the build does not have it yet. */
export function buildFile(ds: DesignSystemBuild, rel: string): string | null {
  const p = join(ds.dir, rel);
  return isFile(p) ? p : null;
}
