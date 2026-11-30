import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { SYSTEM_PATH } from "../../scripts/lib/system-bin.ts";

const scratchPaths = {
  HOME: "home",
  TMPDIR: "tmp",
  XDG_CONFIG_HOME: "home/config",
  XDG_CACHE_HOME: "home/cache",
  XDG_DATA_HOME: "home/data",
  XDG_STATE_HOME: "home/state",
};

const fixed = {
  PATH: SYSTEM_PATH,
  LANG: "C",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_OPTIONAL_LOCKS: "0",
};

const unset = new Set([
  "BUN_INSTALL", "BUN_INSTALL_BIN", "BUN_INSTALL_GLOBAL_DIR", "BUN_OPTIONS",
  "DS_ALLOW_ELECTRON", "DS_AXE_PATH", "DS_PW_ELECTRON_LOADER", "DS_RUN",
  "LOCALAPPDATA", "PLAYWRIGHT_BROWSERS_PATH", "TERM",
]);

// The scan also sees the browser sandbox parameter and the signal list.
const notEnv = new Set(["DS_PROFILE_DIR", "SIGHUP", "SIGINT", "SIGTERM"]);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

export function unclassifiedEnvNames(scripts: string): string[] {
  const names = new Set<string>();
  for (const path of sourceFiles(scripts)) {
    const source = readFileSync(path, "utf8");
    // Direct properties, including the `env` alias used by the CLI parsers.
    for (const match of source.matchAll(/\b(?:env\??\.?|from)(?:\.([A-Z][A-Z0-9_]*)|\[\s*["']([A-Z][A-Z0-9_]*)["']\s*\])/g)) {
      names.add(match[1] ?? match[2]!);
    }
    // Indirect names live in string constants and the environment allowlists.
    for (const match of source.matchAll(/["']([A-Z][A-Z0-9]*_[A-Z0-9_]+)["']|\b(?:of\s*\[|ENV_ALLOWLIST\s*=\s*new Set\(\[)([\s"'A-Z0-9_,]+)\]/g)) {
      if (match[1]) names.add(match[1]);
      for (const name of (match[2] ?? "").matchAll(/["']([A-Z][A-Z0-9_]*)["']/g)) names.add(name[1]!);
    }
  }
  return [...names].filter((name) =>
    !Object.hasOwn(scratchPaths, name) && !Object.hasOwn(fixed, name) && !unset.has(name) && !notEnv.has(name),
  ).sort();
}

/** Construct the child environment from scratch. The caller supplies a fresh private directory. */
export function captureEnv(scripts: string, scratch: string): Record<string, string> {
  const unknown = unclassifiedEnvNames(scripts);
  if (unknown.length) throw new Error(`unclassified environment names: ${unknown.join(", ")}`);
  const env: Record<string, string> = { ...fixed };
  for (const [name, relative] of Object.entries(scratchPaths)) {
    const path = join(scratch, relative);
    mkdirSync(path, { recursive: true });
    env[name] = path;
  }
  return env;
}
