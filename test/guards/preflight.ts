import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { lexJs } from "../../scripts/scan-literals.ts";
import { SYSTEM_PATH } from "../../scripts/lib/system-bin.ts";
import { Effect, Data } from "effect";

/** A failure of preflight.ts: the message names what went wrong. */
class PreflightError extends Data.TaggedError("PreflightError")<{ readonly message: string }> {}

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

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

const identifier = "[A-Za-z_$][\\w$]*";
const quoted = /["']([^"']+)["']/g;

/** Read named environment accesses. A computed key needs a named constant or an enumerated allowlist. */
function environmentReads(source: string, constants: Map<string, string>): Set<string> {
  const { text, inStr } = lexJs(source);
  const names = new Set<string>();
  const aliases = new Set(["env"]);
  for (const match of text.matchAll(/(\w+)\s*:\s*NodeJS\.ProcessEnv\s*=\s*process\.env/g))
    if (!inStr[match.index!]) aliases.add(match[1]!);
  const environment = "(?:process|Bun)\\s*\\.\\s*env";
  for (const match of text.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(${identifier})\\s*=\\s*${environment}\\s*(?=[;,\\n]|$)`, "g")))
    if (!inStr[match.index!]) aliases.add(match[1]!);
  const target = `(?:${environment}|\\b(?:${[...aliases].join("|")}))`;
  const member = new RegExp(`${target}\\s*(?:(?:\\?\\.|\\.)\\s*(${identifier})|(?:\\?\\.)?\\[\\s*(?:["']([^"']+)["']|(${identifier}))\\s*\\])`, "g");
  for (const match of text.matchAll(member)) {
    if (inStr[match.index!]) continue;
    const name = match[1] ?? match[2] ?? constants.get(match[3]!);
    if (name) names.add(name);
  }
  const keyLists = [
    new RegExp(`\\b(?:const|let|var)\\s*\\{([^{}]*)\\}\\s*=\\s*${target}\\b`, "g"),
    new RegExp(`Object\\.assign\\(\\s*${target}\\s*,\\s*\\{([^{}]*)\\}`, "g"),
  ];
  for (const pattern of keyLists) {
    for (const match of text.matchAll(pattern)) {
      if (inStr[match.index!]) continue;
      for (const field of match[1]!.split(",")) {
        const key = /^\s*(?:["']([^"']+)["']|([A-Za-z_$][\w$]*))/.exec(field);
        if (key) names.add(key[1] ?? key[2]!);
      }
    }
  }
  for (const match of text.matchAll(/ENV_ALLOWLIST\s*=\s*new Set\(\[([^\]]*)\]|for\s*\(const\s+(\w+)\s+of\s+\[([^\]]*)\]\)\s*\{\s*const\s+\w+\s*=\s*from\[\2\]/g)) {
    if (inStr[match.index!]) continue;
    for (const literal of (match[1] ?? match[3]!).matchAll(quoted)) names.add(literal[1]!);
  }
  return names;
}

export function unclassifiedEnvNames(scripts: string): string[] {
  const sources = sourceFiles(scripts).map((path) => readFileSync(path, "utf8"));
  const constants = new Map<string, string>();
  // Includes constants imported by another CLI, such as the Electron opt-in key.
  for (const source of sources)
    for (const match of source.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g))
      constants.set(match[1]!, match[2]!);
  const names = new Set(sources.flatMap((source) => [...environmentReads(source, constants)]));
  return [...names].filter((name) =>
    !Object.hasOwn(scratchPaths, name) && !Object.hasOwn(fixed, name) && !unset.has(name),
  ).sort();
}

/** Construct the child environment from scratch. The caller supplies a fresh private directory. */
export function captureEnv(scripts: string, scratch: string): Record<string, string> {
  return Effect.runSync(Effect.gen(function* () {
    const unknown = unclassifiedEnvNames(scripts);
    if (unknown.length) return yield* new PreflightError({ message: `unclassified environment names: ${unknown.join(", ")}` });
    const env: Record<string, string> = { ...fixed };
    for (const [name, relative] of Object.entries(scratchPaths)) {
      const path = join(scratch, relative);
      mkdirSync(path, { recursive: true });
      env[name] = path;
    }
    return env;
  }));
}
