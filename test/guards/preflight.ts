import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { lexJs } from "../../scripts/scan-literals.ts";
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

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && /\.[cm]?[jt]sx?$/.test(path) ? [path] : [];
  });
}

const hostEnv = Symbol("host environment");
function sourceTranspiler(loader: "ts" | "tsx", hostGlobal: string) {
  // Bun resolves shadowing for the host globals and removes TypeScript annotations.
  return new Bun.Transpiler({
    loader,
    deadCodeElimination: false,
    define: {
      process: hostGlobal,
      Bun: hostGlobal,
      // Bun would otherwise substitute its own NODE_ENV default during the scan.
      "process.env.NODE_ENV": `${hostGlobal}.env.NODE_ENV`,
    },
  });
}

type Token = string | Group | typeof hostEnv;
type Group = { open: string; tokens: Token[] };
type Binding = { value: Token | undefined; scope: Scope; keys?: string[] };
type Scope = {
  parent?: Scope;
  functionBody?: boolean;
  bindings: Map<string, Binding>;
};

function group(token: Token | undefined, open: string): Group | undefined {
  return typeof token === "object" && token.open === open ? token : undefined;
}

function sourceTokens(source: string, hostGlobal: string): Token[] {
  const { text, inStr } = lexJs(source);
  const root: Group = { open: "", tokens: [] };
  const stack = [root];
  const closing = new Map([["}", "{"], [")", "("], ["]", "["]]);
  const tokenPattern = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*|\?\.|=>|\.\.\.|[^\s]/uy;
  const regexLiteral = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/y;
  const regexAfter = new Set(["(", "[", "{", "=", ",", ":", ";", "?", "!", "&&", "||", "&", "|", "return", "throw", "case", "=>"]);
  let previous = "";
  for (let at = 0; at < text.length;) {
    if (inStr[at] || /\s/.test(text[at]!)) {
      at++;
      continue;
    }
    regexLiteral.lastIndex = tokenPattern.lastIndex = at;
    const match = (text[at] === "/" && (!previous || regexAfter.has(previous)) ? regexLiteral.exec(text) : null)
      ?? tokenPattern.exec(text);
    if (!match) break;
    const token = match[0];
    at += token.length;
    const current = stack.at(-1)!;
    if (closing.get(token) === current.open) {
      stack.pop();
    } else if (token === "{" || token === "(" || token === "[") {
      const nested = { open: token, tokens: [] };
      current.tokens.push(nested);
      stack.push(nested);
    } else if (token === "env" && current.tokens.at(-2) === hostGlobal &&
      (previous === "." || previous === "?.")) {
      current.tokens.splice(-2, 2, hostEnv);
    } else {
      current.tokens.push(token);
    }
    previous = token;
  }
  return root.tokens;
}

const isIdentifier = (token: Token | undefined): token is string =>
  typeof token === "string" && /^[$_\p{ID_Start}][$\u200c\u200d\p{ID_Continue}]*$/u.test(token);

function* commaFields(tokens: Token[]): Iterable<Token[]> {
  let start = 0;
  for (let end = 0; end <= tokens.length; end++) {
    if (end < tokens.length && tokens[end] !== ",") continue;
    if (start < end) yield tokens.slice(start, end);
    start = end + 1;
  }
}

function bind(scope: Scope, field: Token[], initializerScope = scope) {
  const [name, equals, value] = field;
  if (isIdentifier(name)) {
    scope.bindings.set(name, {
      value: equals === "=" && field.length === 3 ? value : undefined,
      scope: initializerScope,
    });
    return;
  }
  if (typeof name !== "object") return;
  for (const part of commaFields(name.tokens)) {
    const colon = name.open === "{" ? part.indexOf(":") : -1;
    const target = colon < 0 ? part : part.slice(colon + 1);
    bind(scope, target[0] === "..." ? [target[1]!] : [target[0]!]);
  }
}

function findBinding(name: string, scope: Scope): Binding | undefined {
  for (let current: Scope | undefined = scope; current; current = current.parent) {
    const binding = current.bindings.get(name);
    if (binding) return binding;
  }
  return undefined;
}

function readsHostEnv(token: Token | undefined, scope: Scope): boolean {
  const seen = new Set<Binding>();
  while (token !== hostEnv && isIdentifier(token)) {
    const binding = findBinding(token, scope);
    if (!binding || seen.has(binding)) return false;
    seen.add(binding);
    token = binding.value;
    scope = binding.scope;
  }
  return token === hostEnv;
}

const memberOperators = new Set([".", "?."]);
const nonFunctions = new Set(["if", "for", "while", "switch", "with"]);
const keyName = (token: Token | undefined) =>
  typeof token === "string" && /^["']/.test(token) ? token.slice(1, -1) : undefined;

/** Read named environment accesses. A computed key needs a named constant or an enumerated allowlist. */
function environmentReads(source: string, constants: Map<string, string>, jsx = false): Set<string> {
  const names = new Set<string>();
  const root: Scope = { bindings: new Map(), functionBody: true };
  const listKeys = (list: Group) =>
    [...commaFields(list.tokens)].flatMap((field) => field.length === 1 ? keyName(field[0]) ?? [] : []);
  const fields = (object: Group) => {
    for (const [key] of commaFields(object.tokens)) {
      const name = keyName(key) ?? (isIdentifier(key) ? key : undefined);
      if (name) names.add(name);
    }
  };
  const walk = (tokens: Token[], scope: Scope) => {
    for (let at = 0; at < tokens.length; at++) {
      const kind = tokens[at];
      const before = tokens[at - 1];
      if (before !== undefined && before !== ";" && before !== "export" && before !== ":" && !group(before, "{")) continue;
      const declaration = kind === "async" && tokens[at + 1] === "function" ? at + 1 : at;
      if (tokens[declaration] === "function" || kind === "class") {
        const name = tokens[tokens[declaration + 1] === "*" ? declaration + 2 : declaration + 1];
        if (isIdentifier(name)) bind(scope, [name]);
        continue;
      }
      if (kind !== "const" && kind !== "let" && kind !== "var") continue;
      const end = tokens.indexOf(";", at + 1);
      const fields = tokens.slice(at + 1, end < 0 ? undefined : end);
      let owner = scope;
      while (kind === "var" && owner.parent && !owner.functionBody) owner = owner.parent;
      for (const field of commaFields(fields)) bind(owner, field, scope);
    }
    for (let at = 0; at < tokens.length; at++) {
      const token = tokens[at];
      const before = tokens[at - 1];
      const next = tokens[at + 1];
      const after = tokens[at + 2];
      const params = group(token, "(");
      const body = params && (group(next, "{") ?? (next === "=>" ? group(after, "{") : undefined));
      if (params && before === "for") {
        const loop: Scope = { parent: scope, bindings: new Map() };
        walk(params.tokens, loop);
        const [kind, name, of, values] = params.tokens;
        const list = group(values, "[");
        if (kind === "const" && isIdentifier(name) && of === "of" && list) {
          loop.bindings.set(name, { value: undefined, scope: loop, keys: listKeys(list) });
        }
        if (body) {
          walk(body.tokens, { parent: loop, bindings: new Map() });
          at++;
        } else {
          const end = tokens.indexOf(";", at + 1);
          walk(tokens.slice(at + 1, end < 0 ? undefined : end + 1), loop);
          at = end < 0 ? tokens.length : end;
        }
        continue;
      }
      if (params && (next === "=>" || body && !(typeof before === "string" && nonFunctions.has(before)))) {
        const fn: Scope = { parent: scope, functionBody: true, bindings: new Map() };
        const name = before;
        if (isIdentifier(name) && (tokens[at - 2] === "function" ||
          (tokens[at - 2] === "*" && tokens[at - 3] === "function"))) bind(fn, [name]);
        for (const param of commaFields(params.tokens)) bind(fn, param);
        walk(params.tokens, fn);
        if (body) {
          walk(body.tokens, { parent: fn, bindings: new Map() });
          at += next === "=>" ? 2 : 1;
        } else {
          let end = at + 2;
          while (end < tokens.length && tokens[end] !== "," && tokens[end] !== ";") end++;
          walk(tokens.slice(at + 2, end), fn);
          at = end - 1;
        }
        continue;
      }
      if (typeof token === "object") {
        const nested = token.open === "{" ? { parent: scope, bindings: new Map() } : scope;
        walk(token.tokens, nested);
      }
      if (typeof before === "string" && memberOperators.has(before)) continue;
      if (readsHostEnv(token, scope)) {
        const key = group(next === "?." ? after : next, "[")?.tokens;
        const computed = key?.length === 1 && isIdentifier(key[0]) ? key[0] : undefined;
        const binding = computed ? findBinding(computed, scope) : undefined;
        for (const name of binding?.keys ?? []) names.add(name);
        const member = key?.length === 1
          ? keyName(key[0]) ?? (binding ? keyName(binding.value) : computed && constants.get(computed))
          : typeof next === "string" && memberOperators.has(next) && isIdentifier(after) ? after : undefined;
        if (member) names.add(member);
        const endOfValue = next === undefined || next === "," || next === ";";
        const pattern = before === "=" && endOfValue ? group(tokens[at - 2], "{") : undefined;
        if (pattern) fields(pattern);
      }
      if (token === "Object" && next === "." && after === "assign") {
        const args = group(tokens[at + 3], "(")?.tokens;
        const target = args?.[1] === "," ? args[0] : undefined;
        const object = group(args?.[2], "{");
        if (object && readsHostEnv(target, scope)) fields(object);
      }
      // The runner enumerates inherited keys when it makes the child environment.
      if (token === "ENV_ALLOWLIST" && next === "=" && after === "new" && tokens[at + 3] === "Set") {
        const list = group(group(tokens[at + 4], "(")?.tokens[0], "[");
        if (list) for (const name of listKeys(list)) names.add(name);
      }
    }
  };

  let hostGlobal = "__dsCaptureHostGlobal";
  while (source.includes(hostGlobal)) hostGlobal += "_";
  const transpiled = sourceTranspiler(jsx ? "tsx" : "ts", hostGlobal).transformSync(source);
  walk(sourceTokens(transpiled, hostGlobal), root);
  return names;
}

export function unclassifiedEnvNames(scripts: string): string[] {
  const sources = sourceFiles(scripts).map((path) => ({
    source: readFileSync(path, "utf8"),
    jsx: path.endsWith("x"),
  }));
  const constants = new Map<string, string>();
  // Includes constants imported by another CLI, such as the Electron opt-in key.
  for (const { source } of sources)
    for (const match of source.matchAll(/\bconst\s+([A-Z][A-Z0-9_]*)\s*=\s*["']([A-Za-z_][A-Za-z0-9_]*)["']/g))
      constants.set(match[1]!, match[2]!);
  const names = new Set(sources.flatMap(({ source, jsx }) => [...environmentReads(source, constants, jsx)]));
  return [...names].filter((name) =>
    !Object.hasOwn(scratchPaths, name) && !Object.hasOwn(fixed, name) && !unset.has(name),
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
