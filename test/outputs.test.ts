/**
 * Contracts of the published artifacts: tokens.css, the JS module, the Tailwind theme, the guides
 * and package.json. Each test reads what a consumer reads.
 */
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import {
  cascade,
  computeInTheme,
  computePinned,
  cssVarOf,
  declaredVars,
  type El,
  PKG,
  parseCss,
  parseStylesheet,
  readJson,
  readText,
  SELECTORS,
  type Theme,
  THEMES,
  tokensCss,
  varRefs,
} from "./support.ts";

const CUSTOM_PROPERTY = /^--ds-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Every token path: base paths, then theme paths (both themes share them). */
function allPaths(): string[] {
  return [...Object.keys(readJson("dist/json/base.json")), ...Object.keys(readJson("dist/json/light.json"))];
}

describe("dist/css/tokens.css", () => {
  test("holds --ds-* custom properties and one color-scheme per theme block: :root, then the light block, then the dark block", () => {
    const blocks = parseCss(readText("dist/css/tokens.css")); // throws on any text outside a block
    // Order is behavior: the dark block must follow `:root, ...light` to win at equal specificity.
    expect(blocks.map((b) => b.prelude)).toEqual([SELECTORS.root, SELECTORS.light, SELECTORS.dark]);
    const scheme: Record<string, string | undefined> = { [SELECTORS.light]: "light", [SELECTORS.dark]: "dark" };
    for (const { prelude, declarations } of blocks) {
      const names = declarations.map(([property]) => property);
      const invalid = declarations.filter(([p, value]) => (p === "color-scheme" ? value !== scheme[prelude] : !CUSTOM_PROPERTY.test(p) || !value));
      expect({ prelude, invalid }).toEqual({ prelude, invalid: [] });
      expect({ prelude, repeated: names.filter((n, i) => names.indexOf(n) !== i) }).toEqual({ prelude, repeated: [] });
      expect({ prelude, scheme: names.includes("color-scheme") }).toEqual({ prelude, scheme: prelude in scheme });
    }
  });

  test("light and dark share their token paths: JSON keys, switch blocks and pinned variables", () => {
    const paths = Object.keys(readJson("dist/json/light.json"));
    expect(Object.keys(readJson("dist/json/dark.json")).sort()).toEqual([...paths].sort());
    const css = tokensCss();
    for (const theme of THEMES) {
      // Each switch block points every --ds-<path> at the theme's pinned --ds-<theme>-<path>, and nothing else.
      expect(Object.fromEntries(css[theme])).toEqual(Object.fromEntries(paths.map((p) => [cssVarOf(p), `var(${cssVarOf(p, theme)})`])));
      // :root declares the pinned variable for every theme path.
      expect(paths.map((p) => cssVarOf(p, theme)).filter((name) => !css.root.has(name))).toEqual([]);
    }
  });

  test("every variable computes to its resolved value from dist/json, in light and in dark", () => {
    const css = tokensCss();
    const wrong: string[] = [];
    const expectValue = (label: string, compute: () => string, want: unknown) => {
      let got: string;
      try {
        got = compute();
      } catch (error) {
        wrong.push(`${label}: ${(error as Error).message}`);
        return;
      }
      if (got !== String(want)) wrong.push(`${label}: ${got} (expected ${want})`);
    };
    for (const [path, value] of Object.entries(readJson("dist/json/base.json"))) {
      expectValue(cssVarOf(path), () => computePinned(css, cssVarOf(path)), value);
    }
    for (const theme of THEMES) {
      for (const [path, value] of Object.entries(readJson(`dist/json/${theme}.json`))) {
        expectValue(cssVarOf(path, theme), () => computePinned(css, cssVarOf(path, theme)), value);
        expectValue(`${cssVarOf(path)} in ${theme}`, () => computeInTheme(css, theme, cssVarOf(path)), value);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("theme switch: tokens.css (light first) and tokens-dark-first.css (dark first)", () => {
  type Case = [label: string, chain: El[], theme: Theme];
  const other = { light: "dark", dark: "light" } as const;
  /** Elements and the theme each must render, for a sheet whose :root theme is `first`. */
  const cases = (first: Theme): Case[] => [
    ["the root, no attribute", [{ root: true }], first],
    [`the root, data-theme="${first}"`, [{ root: true, theme: first }], first],
    [`the root, data-theme="${other[first]}"`, [{ root: true, theme: other[first] }], other[first]],
    [`the root, class "${other[first]}"`, [{ root: true, className: other[first] }], other[first]],
    [`a data-theme="${other[first]}" region`, [{ root: true }, { theme: other[first] }], other[first]],
    [`a "${first}" region inside a "${other[first]}" root`, [{ root: true, theme: other[first] }, { className: first }], first],
    ["a plain element inside a switched region", [{ root: true }, { theme: other[first] }, {}], other[first]],
  ];
  const sheets: Array<[file: string, first: Theme]> = [
    ["dist/css/tokens.css", "light"],
    ["dist/css/tokens-dark-first.css", "dark"],
  ];

  test.each(sheets)("%s: every theme variable and color-scheme follow the nearest theme, the root default being %s", (file, first) => {
    const blocks = parseCss(readText(file));
    const wrong: string[] = [];
    for (const [label, chain, theme] of cases(first)) {
      const get = cascade([blocks], chain);
      if (get("color-scheme") !== theme) wrong.push(`${label}: color-scheme ${get("color-scheme")}`);
      for (const [path, value] of Object.entries(readJson(`dist/json/${theme}.json`))) {
        const got = get(cssVarOf(path));
        if (got !== String(value)) wrong.push(`${label}: ${cssVarOf(path)} = ${got} (expected ${theme} ${value})`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("tokens-dark-first.css declares the same variables as tokens.css; only the block order and the :root theme differ", () => {
    const declarations = (file: string) =>
      Object.fromEntries(parseCss(readText(file)).map((b) => [b.prelude.replace(/^:root, (?=\[)/, ""), Object.fromEntries(b.declarations)]));
    expect(declarations("dist/css/tokens-dark-first.css")).toEqual(declarations("dist/css/tokens.css"));
    expect(parseCss(readText("dist/css/tokens-dark-first.css")).map((b) => b.prelude)).toEqual([
      ":root",
      ':root, [data-theme="dark"], .dark',
      '[data-theme="light"], .light',
    ]);
  });
});

describe("dist/js", () => {
  test("exports resolved values and cssVar()", async () => {
    const js = await import("../dist/js/index.js");
    expect(js.tokens.light.color.surface.page).toBe("#fdfdfd");
    expect(js.flat.base["space.1"]).toBe("4px");
    expect(js.cssVar("space.2")).toBe("var(--ds-space-2)");
    expect(js.cssVar("color.surface.page")).toBe("var(--ds-color-surface-page)");
    expect(js.cssVar("color.surface.page", "dark")).toBe("var(--ds-dark-color-surface-page)");
    expect(() => js.cssVar("color.surface.nope")).toThrow(/color\.surface\.nope/);
    expect(() => js.cssVar("color.surface.page", "sepia")).toThrow(/sepia/);
    // Flat and nested values match dist/json (Sequence and Docs Publish import flat).
    for (const scope of ["base", ...THEMES]) expect(js.flat[scope]).toEqual(readJson(`dist/json/${scope}.json`));
    expect(js.tokens).toEqual(readJson("dist/json/tokens.json"));
  });

  test("index.d.ts declares cssVar and the TokenPath type", () => {
    const dts = readText("dist/js/index.d.ts");
    expect(dts).toMatch(/export (?:declare )?function cssVar\([^)]*\bTokenPath\b/);
    expect(dts).toMatch(/export type TokenPath\b/);
  });
});

describe("dist/js/place", () => {
  test("ships the place helpers and their types from scripts/lib/place", async () => {
    const place = await import("../dist/js/place.js");
    expect(Object.keys(place).sort()).toEqual(["checkPlaceIds", "placeAttrs", "placeOf"]);
    expect(place.placeOf({ kind: "session", id: "ses_1" })).toEqual({ id: "session:ses_1" });
    const dts = readText("dist/js/place.d.ts");
    for (const name of ["placeAttrs", "placeOf", "checkPlaceIds"]) expect(dts).toMatch(new RegExp(`export declare function ${name}\\(`));
    expect(dts).toMatch(/export type PlaceAttrs\b/);
  });
});

describe("dist/tailwind/theme.css", () => {
  test("maps Tailwind keys onto --ds-* variables in one @theme inline block, each key once", () => {
    const main = parseStylesheet(readText("dist/tailwind/theme.css")).blocks.filter((b) => b.prelude === "@theme inline");
    expect(main).toHaveLength(1);
    const keys = main[0].declarations.map(([key]) => key);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    const theme = new Map(main[0].declarations);
    expect(theme.get("--spacing")).toBe("var(--ds-space-1)");
    expect(theme.get("--background-color-page")).toBe("var(--ds-color-surface-page)");
    expect(theme.get("--text-color-ink")).toBe("var(--ds-color-text-ink)");
    expect(theme.get("--border-color-rule")).toBe("var(--ds-color-border-default)");
  });

  test("maps the image border, card shadows, motion blur, easings and control heights to their utilities, in v4 and the v3 preset", () => {
    const theme = new Map(parseStylesheet(readText("dist/tailwind/theme.css")).blocks.find((b) => b.prelude === "@theme inline")!.declarations);
    expect(Object.fromEntries(["--border-color-rule-image", "--shadow-card", "--shadow-card-hover", "--blur-motion", "--ease-out", "--ease-swap", "--height-control-sm", "--height-control-md", "--height-control-lg"].map((k) => [k, theme.get(k)]))).toEqual({
      "--border-color-rule-image": "var(--ds-color-border-image)",
      "--shadow-card": "var(--ds-shadow-card)",
      "--shadow-card-hover": "var(--ds-shadow-card-hover)",
      "--blur-motion": "var(--ds-blur-motion)",
      "--ease-out": "var(--ds-motion-easing-out)",
      "--ease-swap": "var(--ds-motion-easing-swap)",
      "--height-control-sm": "var(--ds-control-height-sm)",
      "--height-control-md": "var(--ds-control-height-md)",
      "--height-control-lg": "var(--ds-control-height-lg)",
    });
    const { theme: v3 } = createRequire(import.meta.url)(join(PKG, "dist/tailwind/preset-v3.cjs"));
    expect(v3.extend.height).toMatchObject({ "control-sm": "var(--ds-control-height-sm)", "control-md": "var(--ds-control-height-md)", "control-lg": "var(--ds-control-height-lg)" });
    expect(v3.boxShadow).toMatchObject({ card: "var(--ds-shadow-card)", "card-hover": "var(--ds-shadow-card-hover)" });
    expect(v3.blur).toMatchObject({ motion: "var(--ds-blur-motion)" });
    expect(v3.transitionTimingFunction).toMatchObject({ out: "var(--ds-motion-easing-out)", swap: "var(--ds-motion-easing-swap)" });
  });

  test("references only declared variables, never a theme-pinned one (utilities follow data-theme)", () => {
    const refs = [...varRefs(readText("dist/tailwind/theme.css"))];
    const declared = declaredVars();
    const pinned = new Set(THEMES.flatMap((t) => Object.keys(readJson(`dist/json/${t}.json`)).map((p) => cssVarOf(p, t))));
    expect(refs).toContain("--ds-color-surface-page");
    expect(refs.filter((name) => !declared.has(name))).toEqual([]);
    expect(refs.filter((name) => pinned.has(name))).toEqual([]);
  });

  test("redefines `dark:` with the dark block's selectors, so it follows data-theme instead of the OS", () => {
    const { statements } = parseStylesheet(readText("dist/tailwind/theme.css"));
    const own = SELECTORS.dark.split(", ").flatMap((selector) => [selector, `${selector} *`]);
    expect(statements).toEqual([`@custom-variant dark (&:where(${own.join(", ")}));`]);
    expect(statements[0]).toBe('@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *, .dark, .dark *));');
  });
});

describe("dist/tailwind/strict.css", () => {
  test("is one @theme block that resets Tailwind's default palette, type, radius and shadow namespaces", () => {
    const blocks = parseCss(readText("dist/tailwind/strict.css"));
    expect(blocks.map((b) => b.prelude)).toEqual(["@theme"]);
    const resets = blocks[0].declarations;
    expect(resets.filter(([namespace, value]) => !/^--[a-z]+(?:-[a-z]+)*-\*$/.test(namespace) || value !== "initial")).toEqual([]);
    const namespaces = resets.map(([namespace]) => namespace);
    expect(namespaces).toEqual(
      expect.arrayContaining(["--color-*", "--text-*", "--shadow-*", "--inset-shadow-*", "--drop-shadow-*", "--radius-*", "--font-*", "--font-weight-*"]),
    );
    // Spacing, breakpoints, containers and animations stay.
    expect(namespaces.filter((n) => ["--spacing-*", "--breakpoint-*", "--container-*", "--animate-*"].includes(n))).toEqual([]);
  });
});

describe("css/layout.css", () => {
  test("uses only variables declared in tokens.css", () => {
    const refs = [...varRefs(readText("css/layout.css"))];
    const declared = declaredVars();
    expect(refs.length).toBeGreaterThan(0);
    expect(refs.filter((name) => !declared.has(name))).toEqual([]);
  });

  const circle = "M12 2a10 10 0 1 0 .1 0Z";
  const check = circle + "M7 12l3 3 7-7";
  const states = [
    ["not-started", "Not started", "neutral", circle],
    ["in-progress", "Building", "info", circle + "M8 12h.1M12 12h.1M16 12h.1"],
    ["needs-you", "Needs you", "decision", "M12 12a5 5 0 1 0-.1 0ZM4 22q1-6 8-6t8 6"],
    ["blocked", "Blocked", "decision", circle + "M10 8v8m4-8v8"],
    ["accepted", "Accepted", "success", check],
    ["override", "Override", "warning", "M12 2l9 4v6q-1 6-9 10-8-4-9-10V6zM12 8v5m0 3v.1"],
    ["passed", "Passed", "success", check],
    ["failed", "Failed", "danger", "M8 2h8l6 6v8l-6 6H8l-6-6V8zM9 9l6 6m0-6-6 6"],
    ["not-run", "Not run", "neutral", circle],
  ] as const;

  test("only the 9 known states generate a status mark", () => {
    const css = readText("css/layout.css");
    const generators = [...css.matchAll(/([^{}]+)\{([^{}]*)/g)].filter(
      ([, selector, body]) => selector!.includes(".ds-status") && /\bcontent\s*:/.test(body!),
    );
    expect(generators).toHaveLength(1);
    const [, selector, body] = generators[0]!;
    const scope = selector!.trim().match(/^\.ds-status:is\(([^)]+)\)::before$/);
    expect(scope?.[1]?.split(",").map((s) => s.trim()).sort()).toEqual(
      states.map(([state]) => `[data-state="${state}"]`).sort(),
    );
    expect(body).toContain('content: ""');
    expect(body).toContain("background-color: currentColor");
  });

  test("each status keeps its tone, mask and word in both guide themes", () => {
    const css = readText("css/layout.css");
    const guide = readText("dist/guide/index.html");
    expect(guide).toContain('href="../../css/layout.css"');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    function rule(selector: string) {
      return rules.find(([, selectors]) => selectors!.split(",").some((s) => s.trim() === selector))?.[2];
    }
    for (const [state, word, tone, path] of states) {
      const selector = `.ds-status[data-state="${state}"]`;
      expect(rule(selector)).toContain(`color: var(--ds-color-status-${tone}-text)`);
      const mask = rule(selector + "::before");
      expect(mask).toContain("mask-image: url(");
      expect(mask).toContain(`path d='${path}'`);
      for (const theme of THEMES) {
        expect(guide).toContain(
          `<td data-theme="${theme}"><span class="ds-status" data-state="${state}">${word}</span></td>`,
        );
      }
    }
  });
});

describe("guides", () => {
  test("dist/guide/tokens.md has a row for every token", () => {
    const md = readText("dist/guide/tokens.md");
    const rows = new Set([...md.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map((m) => m[1]));
    expect(rows.has("color.surface.page")).toBe(true);
    expect(allPaths().filter((path) => !rows.has(path))).toEqual([]);
  });

  test("dist/guide/index.html links ../css/tokens.css and uses only declared variables", () => {
    const html = readText("dist/guide/index.html");
    const hrefs = [...html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toContain("../css/tokens.css");
    expect(existsSync(join(PKG, "dist/guide", "../css/tokens.css"))).toBe(true);
    const refs = [...varRefs(html)];
    const declared = declaredVars();
    expect(refs).toContain("--ds-color-surface-page");
    expect(refs.filter((name) => !declared.has(name))).toEqual([]);
  });

  test("dist/guide/index.html and templates/app-shell-demo.html load the package's own css/fonts.css", () => {
    const fontLinks = (path: string) =>
      [...readText(path).matchAll(/<link\b[^>]*\bhref="([^"]+\/fonts\.css)"/g)].map((m) => resolve(PKG, dirname(path), m[1]));
    const guide = fontLinks("dist/guide/index.html");
    expect(guide).toEqual([join(PKG, "css/fonts.css")]);
    expect(guide).toEqual(fontLinks("templates/app-shell-demo.html"));
  });
});

describe("package.json", () => {
  const pkg = readJson("package.json");

  test("is the public, dependency-free ES module @codecaine-ai/design-system, with a semver version (every repack bumps it)", () => {
    expect(pkg).toMatchObject({ name: "@codecaine-ai/design-system", type: "module" });
    expect(pkg.publishConfig.access).toBe("public");
    // SemVer 2.0.0: major.minor.patch, then an optional prerelease and build metadata.
    expect(pkg.version).toMatch(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(\.(0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/);
    // Nothing a consumer installs. devDependencies (the port preset's effect pin and typecheck tools) never install
    // with the package, and the build path (scripts/build.ts and its imports) imports none of them.
    for (const key of ["dependencies", "peerDependencies", "optionalDependencies"]) expect(pkg).not.toHaveProperty(key);
  });

  test("exports resolve to the files the package ships", () => {
    const resolveExport = (subpath: string) => relative(PKG, Bun.resolveSync(`${pkg.name}${subpath}`, PKG));
    expect(Object.keys(pkg.exports)).toEqual(
      expect.arrayContaining([
        ".",
        "./place",
        "./fonts.css",
        "./fonts/*",
        "./tokens.css",
        "./tokens-dark-first.css",
        "./layout.css",
        "./host-contract.css",
        "./host-contract-dark-first.css",
        "./tailwind.css",
        "./tailwind-strict.css",
        "./tailwind-v3-preset",
        "./json/*",
        "./package.json",
      ]),
    );
    // Every condition's target exists (Bun resolves only its own conditions; Tailwind and Vite read "style").
    const targets = (entry: unknown): string[] =>
      typeof entry === "string" ? [entry] : entry && typeof entry === "object" ? Object.values(entry).flatMap(targets) : [];
    const onDisk = (target: string) => existsSync(join(PKG, target.includes("*") ? target.slice(0, target.indexOf("*")) : target));
    expect(targets(pkg.exports).filter((target) => !onDisk(target))).toEqual([]);
    expect(resolveExport("")).toBe("dist/js/index.js");
    expect(relative(PKG, join(PKG, pkg.exports["."].types))).toBe("dist/js/index.d.ts");
    expect(resolveExport("/place")).toBe("dist/js/place.js");
    expect(relative(PKG, join(PKG, pkg.exports["./place"].types))).toBe("dist/js/place.d.ts");
    expect(resolveExport("/tokens.css")).toBe("dist/css/tokens.css");
    expect(resolveExport("/layout.css")).toBe("css/layout.css");
    expect(resolveExport("/tailwind.css")).toBe("dist/tailwind/theme.css");
    expect(resolveExport("/tailwind-strict.css")).toBe("dist/tailwind/strict.css");
    expect(resolveExport("/fonts.css")).toBe("css/fonts.css");
    expect(resolveExport("/fonts/Inter-Regular.woff2")).toBe("fonts/Inter-Regular.woff2");
    expect(resolveExport("/tokens-dark-first.css")).toBe("dist/css/tokens-dark-first.css");
    expect(resolveExport("/host-contract.css")).toBe("dist/css/host-contract.css");
    expect(resolveExport("/host-contract-dark-first.css")).toBe("dist/css/host-contract-dark-first.css");
    expect(resolveExport("/tailwind-v3-preset")).toBe("dist/tailwind/preset-v3.cjs");
    for (const name of ["base", ...THEMES, "tokens"]) expect(resolveExport(`/json/${name}.json`)).toBe(`dist/json/${name}.json`);
    expect(resolveExport("/package.json")).toBe("package.json");
  });

  test("has build, check and test scripts", () => {
    expect(pkg.scripts.build).toContain("scripts/build.ts");
    expect(pkg.scripts.check).toMatch(/scripts\/build\.ts.*--check/);
    expect(pkg.scripts.test).toContain("bun test");
  });
});
