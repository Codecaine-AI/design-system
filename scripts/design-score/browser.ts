/**
 * Chromium and axe-core for design:score.
 *
 * Playwright is Core's own (pinPlaywright from lib/playwright.ts, hashed on load). The browser is the
 * headless shell Playwright expects; when that revision is not in the cache, the newest cached
 * chromium_headless_shell-* is used instead and the scorecard says so (design:score installs nothing).
 *
 * axe-core is a pinned design-system dev dependency, so the fixtures and a checkout's runs have it on
 * every machine. Its axe.min.js comes from DS_AXE_PATH, else the design system's own node_modules, else
 * Core's node_modules, else the first known copy on this machine; R-axe is n/a when none is found. The
 * file's path, version and sha256 go into the scorecard.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";

import { LAUNCH_OPTIONS } from "../lib/capture";
import { browserCache, headlessShellIn, headlessShellPath, pinPlaywright, playwrightAnchor, playwrightVersion } from "../lib/playwright";
import { Data, Effect, Schema } from "effect";
import { thrown } from "../lib/thrown";
import { envSetting } from "../lib/env";

/** No Chromium that design:score can launch. */
class BrowserLaunchError extends Data.TaggedError("BrowserLaunchError")<{ readonly message: string }> {}

export const BrowserInfo = Schema.Struct({
  browser: Schema.mutableKey(Schema.Any),
  playwright: Schema.mutableKey(Schema.String),
  executable: Schema.mutableKey(Schema.String),
  version: Schema.mutableKey(Schema.String),
  fallback: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** One line for the console when the fallback is used. */
  fallbackLine: Schema.mutableKey(Schema.optional(Schema.NullOr(Schema.String)))
})
export type BrowserInfo = typeof BrowserInfo.Type

/** The newest cached chromium_headless_shell-<rev> executable, or null. */
function cachedShell(): string | null {
  const cache = browserCache();
  if (!existsSync(cache)) return null;
  const revs = readdirSync(cache)
    .map((name) => /^chromium_headless_shell-(\d+)$/.exec(name))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => Number(m[1]))
    .sort((a, b) => b - a);
  for (const rev of revs) {
    const path = headlessShellIn(join(cache, `chromium_headless_shell-${rev}`));
    if (existsSync(path)) return path;
  }
  return null;
}

// Stays an async function: it fails only through the Promise APIs it awaits, and has no failure of its own to type.
export async function launch(root: string): Promise<BrowserInfo> {
  const playwright = pinPlaywright(root);
  // Playwright's own headless shell, else a cached chromium_headless_shell-* (fallback says why).
  const chosen = Effect.try({ try: () => ({ executable: headlessShellPath(root).path, fallback: null as string | null }), catch: thrown }).pipe(
    Effect.catch(({ cause: error }) => {
      const shell = cachedShell();
      if (!shell) return Effect.fail(new BrowserLaunchError({ message: `no Chromium for Playwright ${playwrightVersion(root)} (${error instanceof Error ? error.message : error}), and no chromium_headless_shell-* is cached` }));
      return Effect.succeed({ executable: shell, fallback: `${error instanceof Error ? error.message : error}; using the cached ${shell}` as string | null });
    }),
  );
  const { executable, fallback } = Effect.runSync(chosen);
  const rev = (p: string) => /chromium_headless_shell-(\d+)/.exec(p)?.[1] ?? "?";
  const wanted = fallback ? /chromium_headless_shell-(\d+)/.exec(fallback)?.[1] ?? null : null;
  const browser = await playwright.chromium.launch({
    ...LAUNCH_OPTIONS,
    // Animations must run for the motion checks: keep threaded animation on.
    args: LAUNCH_OPTIONS.args.filter((a) => a !== "--disable-threaded-animation"),
    executablePath: executable,
  });
  const fallbackLine = fallback
    ? `Chromium: Playwright ${playwrightVersion(root)} wants headless shell r${wanted ?? "?"}, which is not cached; using cached r${rev(executable)} (Chromium ${browser.version()}). Nothing is downloaded; scores are comparable only between runs on the same build.`
    : null;
  return { browser, playwright: playwrightVersion(root), executable, version: browser.version(), fallback, fallbackLine };
}

export const AxeSource = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  version: Schema.mutableKey(Schema.String),
  sha256: Schema.mutableKey(Schema.String),
  source: Schema.mutableKey(Schema.String)
})
export type AxeSource = typeof AxeSource.Type

/** Known copies, relative to the workspace's codebases/ folder (the checked tree, then Ford's own). */
const KNOWN_AXE = ["experiments/skitzo/apps/frontend/node_modules/axe-core/axe.min.js"];

/** axe.min.js, or null (R-axe is then n/a). `root` is the workspace tree the tool checks. */
export function findAxe(root: string): AxeSource | null {
  const candidates: string[] = [];
  const axePath = envSetting("DS_AXE_PATH");
  if (axePath) candidates.push(axePath);
  for (const from of [import.meta.path, playwrightAnchor(root)]) {
    try {
      candidates.push(createRequire(from).resolve("axe-core/axe.min.js"));
    } catch {
      // not in the design system's node_modules, or not in Core's
    }
  }
  for (const rel of KNOWN_AXE) candidates.push(join(root, rel), join(homedir(), "workspace/codebases", rel));
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const source = readFileSync(path, "utf8");
    const version = /axe v([\d.]+)/.exec(source.slice(0, 400))?.[1] ?? "unknown";
    return { path, version, sha256: createHash("sha256").update(source).digest("hex"), source };
  }
  return null;
}
