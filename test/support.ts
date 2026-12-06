/**
 * Shared test helpers: read package files and evaluate the generated CSS the way a browser would.
 *
 * The CSS parser accepts exactly what the build writes (flat blocks of declarations, plus comments)
 * and throws on anything else, so a format change fails loudly instead of slipping past a test.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Schema, Effect, Data } from "effect"
import { workspaceRoot as checkoutTree } from "../scripts/lib/registry";

/** A failure of support.ts: the message names what went wrong. */
class TestSupportError extends Data.TaggedError("TestSupportError")<{ readonly message: string }> {}

/** Package root. */
export const PKG = join(import.meta.dir, "..");

/**
 * The workspace tree around the package, for tests that compare against sibling packages
 * (text-measure's fonts, Core's Tailwind v3): the package's parent when it holds codecaine/core
 * (the owner's tree), else $DS_MIRROR (a rollout worktree). null when neither does; such tests skip.
 */
export function workspaceRoot(): string | null {
  const candidates = [resolve(PKG, ".."), process.env.DS_MIRROR].filter((dir): dir is string => Boolean(dir));
  return candidates.find((dir) => existsSync(join(dir, "codecaine/core/package.json"))) ?? null;
}

let scratchTree: string | null = null;

/**
 * The --root the browser tests hand the tools (Playwright resolves from <root>/codecaine/core): the tree
 * around this checkout when it holds codecaine/core (the owner's tree), else a scratch tree whose
 * codecaine/core links to the Core checkout that holds this package (a fresh clone of Core anywhere).
 * The scratch tree is removed when the test process exits.
 */
export function toolRoot(): string {
  const tree = checkoutTree();
  if (existsSync(join(tree, "codecaine/core/package.json"))) return tree;
  if (scratchTree) return scratchTree;
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), "ds-root-")));
  mkdirSync(join(scratch, "codecaine"));
  symlinkSync(resolve(PKG, ".."), join(scratch, "codecaine", "core"));
  process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
  scratchTree = scratch;
  return scratch;
}

export const THEMES = ["light", "dark"] as const;
export type Theme = (typeof THEMES)[number];

/** Selectors of the three blocks of dist/css/tokens.css, in the order they must appear. */
export const SELECTORS = {
  root: ":root",
  light: ':root, [data-theme="light"], .light',
  dark: '[data-theme="dark"], .dark',
} as const;

export function readText(path: string): string {
  return readFileSync(join(PKG, path), "utf8");
}

/** Parsed JSON; the assertions check its shape. */
export function readJson(path: string): any {
  return JSON.parse(readText(path));
}

/** The documented naming rule: "--ds-", an optional theme, then the path with dots as hyphens. */
export function cssVarOf(path: string, theme?: string): string {
  return `--ds-${theme ? `${theme}-` : ""}${path.split(".").join("-")}`;
}

// CssBlock stays a TypeScript type: it uses the tuple `[property: string, value: string]`.
export interface CssBlock {
  /** Selector or at-rule prelude, whitespace collapsed. */
  prelude: string;
  declarations: Array<[property: string, value: string]>;
}

/** Splits a block body at top-level semicolons (outside quotes and parentheses) into [property, value]. */
function splitDeclarations(body: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  let depth = 0;
  let quote = "";
  let current = "";
  const flush = () => {
    const text = current.trim();
    current = "";
    if (!text) return;
    const colon = text.indexOf(":");
    out.push(colon === -1 ? [text, ""] : [text.slice(0, colon).trim(), text.slice(colon + 1).trim()]);
  };
  for (const ch of body) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")") {
      depth--;
    } else if (ch === ";" && depth === 0) {
      flush();
      continue;
    }
    current += ch;
  }
  flush();
  return out;
}

const BLOCK_RE = /([^{}]+)\{([^{}]*)\}/g;

/** Parses a stylesheet of flat `prelude { declarations }` blocks. Throws on a statement outside a block or nesting. */
export function parseCss(css: string): CssBlock[] {
  return Effect.runSync(Effect.gen(function* () {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const blocks = [...text.matchAll(BLOCK_RE)].map(([, prelude, body]) => ({
      prelude: prelude.trim().replace(/\s+/g, " "),
      declarations: splitDeclarations(body),
    }));
    // Text before a block lands in its prelude; a semicolon there means a stray statement.
    const stray = text.replace(BLOCK_RE, "").trim() || blocks.find((b) => b.prelude.includes(";"))?.prelude;
    if (stray) return yield* new TestSupportError({ message: `CSS outside a flat block: ${stray.slice(0, 160)}` });
    return blocks;
  }));
}

const STATEMENT_RE = /@[a-z-]+\b[^;{}]*;/g;

/** parseCss, plus top-level at-rule statements (`@custom-variant dark (...);`), whitespace collapsed. */
export function parseStylesheet(css: string): { blocks: CssBlock[]; statements: string[] } {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const statements = [...text.matchAll(STATEMENT_RE)].map((m) => m[0].replace(/\s+/g, " ").trim());
  return { blocks: parseCss(text.replace(STATEMENT_RE, "")), statements };
}

// TokensCss stays a TypeScript type: it uses CssBlock, which stays a TypeScript type.
export interface TokensCss {
  blocks: CssBlock[];
  /** Custom properties of the `:root` block: base and theme-pinned variables. */
  root: Map<string, string>;
  /** Custom properties of each theme switch block (its `color-scheme` is left out). */
  light: Map<string, string>;
  dark: Map<string, string>;
}

let tokensCssCache: TokensCss | undefined;

/** dist/css/tokens.css, parsed. Read-only, so one parse serves every test. */
export function tokensCss(): TokensCss {
  if (tokensCssCache) return tokensCssCache;
  const blocks = parseCss(readText("dist/css/tokens.css"));
  const block = (selector: string) =>
    Effect.runSync(Effect.gen(function* () {
      const found = blocks.filter((b) => b.prelude === selector);
      if (found.length !== 1) return yield* new TestSupportError({ message: `dist/css/tokens.css has ${found.length} "${selector}" blocks, expected 1` });
      return new Map(found[0]!.declarations.filter(([property]) => property.startsWith("--")));
    }));
  tokensCssCache = { blocks, root: block(SELECTORS.root), light: block(SELECTORS.light), dark: block(SELECTORS.dark) };
  return tokensCssCache;
}

/** An element in a cascade: the root element, and its data-theme attribute or one class. */
export const El = Schema.Struct({
  root: Schema.mutableKey(Schema.optional(Schema.Boolean)),
  theme: Schema.mutableKey(Schema.optional(Schema.String)),
  className: Schema.mutableKey(Schema.optional(Schema.String))
})
export type El = typeof El.Type

function matches(selector: string, el: El): boolean {
  return Effect.runSync(Effect.gen(function* () {
    if (selector === ":root") return Boolean(el.root);
    const attr = /^\[data-theme="([a-z0-9-]+)"\]$/.exec(selector);
    if (attr) return el.theme === attr[1];
    if (/^\.[a-z0-9-]+$/.test(selector)) return el.className === selector.slice(1);
    return yield* new TestSupportError({ message: `unsupported selector in a generated sheet: ${selector}` });
  }));
}

/**
 * Computed values at the last element of `chain` (outermost first), the way a browser computes them for
 * the flat sheets the build writes: every block whose selector list matches an element applies in source
 * order (the selectors share one specificity), var() substitutes at the element that declares the
 * property, and an undeclared property (custom properties and color-scheme) inherits from the parent.
 */
export function cascade(sheets: CssBlock[][], chain: El[]): (name: string) => string {
  const declared = chain.map((el) => {
    const map = new Map<string, string>();
    for (const block of sheets.flat()) {
      if (block.prelude.startsWith("@")) continue;
      if (block.prelude.split(",").some((selector) => matches(selector.trim(), el))) for (const [p, v] of block.declarations) map.set(p, v);
    }
    return map;
  });
  const value = (at: number, name: string, seen: string[] = []): string =>
    Effect.runSync(Effect.gen(function* () {
      if (seen.includes(`${at}:${name}`)) return yield* new TestSupportError({ message: `var() cycle at ${name}` });
      const raw = declared[at]!.get(name);
      if (raw === undefined) {
        if (at === 0) return yield* new TestSupportError({ message: `${name} is not declared` });
        return value(at - 1, name);
      }
      return raw.replace(VAR_RE, (_, ref: string) => value(at, ref, [...seen, `${at}:${name}`]));
    }));
  return (name) => value(chain.length - 1, name);
}

/** Every custom property declared anywhere in dist/css/tokens.css. */
export function declaredVars(): Set<string> {
  return new Set(tokensCss().blocks.flatMap((b) => b.declarations.map(([property]) => property)));
}

/** Names of the `var(--ds-*)` references in a text. */
export function varRefs(text: string): Set<string> {
  return new Set([...text.matchAll(/var\(\s*(--ds-[a-z0-9-]+)/g)].map((m) => m[1]));
}

const VAR_RE = /var\(\s*(--[a-z0-9-]+)\s*\)/g;

/**
 * Computed value of a custom property, substituting var() references the way a browser does.
 * `scope` holds the declarations on the element; a name not declared there comes from `inherit`,
 * and without `inherit` an undeclared name throws.
 */
function computeVar(name: string, scope: Map<string, string>, inherit?: (name: string) => string, chain: string[] = []): string {
  return Effect.runSync(Effect.gen(function* () {
    if (chain.includes(name)) return yield* new TestSupportError({ message: `var() cycle: ${[...chain, name].join(" -> ")}` });
    const raw = scope.get(name);
    if (raw === undefined) {
      if (inherit) return inherit(name);
      return yield* new TestSupportError({ message: `${name} is not declared` });
    }
    return raw.replace(VAR_RE, (_, ref: string) => computeVar(ref, scope, inherit, [...chain, name]));
  }));
}

/**
 * Value of a base or theme-pinned variable. Computed from the `:root` block alone: a pinned value must not
 * depend on which theme block applies, so a reference to a theme-following name throws here.
 */
export function computePinned(css: TokensCss, name: string): string {
  return computeVar(name, css.root);
}

/** Value of a theme-following `--ds-*` variable inside a `data-theme` region: its block, the rest inherited from `:root`. */
export function computeInTheme(css: TokensCss, theme: Theme, name: string): string {
  return computeVar(name, css[theme], (ref) => computePinned(css, ref));
}
