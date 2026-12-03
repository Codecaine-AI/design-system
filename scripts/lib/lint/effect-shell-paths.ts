// Effects can render a shell directly, through a returned helper, or on each
// arm of a choice. Unknown values and paths that fall through prove nothing.
export type Range = [start: number, end: number];
export type ShellPath = boolean | { call: string } | { both: ShellPath[] } | { child: ShellPath[] };

interface Syntax {
  readonly code: string;
  readonly pairs: ReadonlyMap<number, number>;
  skip(start: number): number;
  end(start: number): number;
}

function every(both: ShellPath[]): ShellPath {
  if (!both.length || both.includes(false)) return false;
  const unknown = both.filter((path) => path !== true);
  return unknown.length === 0 ? true : unknown.length === 1 ? unknown[0]! : { both: unknown };
}

function some(child: ShellPath[]): ShellPath {
  if (child.includes(true)) return true;
  const known = child.filter((path) => path !== false);
  return known.length === 0 ? false : known.length === 1 ? known[0]! : { child: known };
}

export function shellSources(path: ShellPath, source: string | undefined, follow: (ref: string) => Set<string>): Set<string> {
  if (typeof path === "boolean") return new Set(path && source !== undefined ? [source] : []);
  if ("call" in path) return follow(path.call);
  const sources = new Set<string>();
  const alternatives = "both" in path;
  for (const arm of alternatives ? path.both : path.child) {
    const proven = shellSources(arm, source, follow);
    if (alternatives && !proven.size) return proven;
    for (const file of proven) sources.add(file);
  }
  return sources;
}

function* siblings(syntax: Syntax, start: number, end: number): Iterable<number> {
  for (let at = start; at < end; at++) {
    yield at;
    const close = syntax.pairs.get(at);
    if (close !== undefined && close > at) at = close;
  }
}

export function argumentsIn(syntax: Syntax, open: number, close: number): Range[] {
  const args: Range[] = [];
  let start = open + 1;
  for (const at of siblings(syntax, start, close)) {
    if (syntax.code[at] !== ",") continue;
    args.push([start, at]);
    start = at + 1;
  }
  if (syntax.skip(start) < close) args.push([start, close]);
  return args;
}

export interface RenderBuilder {
  readonly end: number;
  readonly shell: boolean;
  readonly children: Range[];
}

function returnedTree(
  syntax: Syntax, range: Range, builders: ReadonlyMap<number, RenderBuilder>,
  call: (start: number, end: number) => string | undefined,
): ShellPath {
  const [from, to] = range;
  const start = syntax.skip(from);
  const end = syntax.code.slice(start, to).trimEnd().length + start;
  if (start >= end) return false;

  const tree = (a: number, b: number) => returnedTree(syntax, [a, b], builders, call);
  const first = syntax.code[start];
  if (syntax.pairs.get(start) === end - 1) {
    if (first === "(") return tree(start + 1, end - 1);
    if (first === "[") return some(argumentsIn(syntax, start, end - 1).map(([a, b]) => tree(a, b)));
  }

  // The comma operator discards its left operand. Ternary alternatives and
  // short-circuit operands must each independently preserve the shell.
  let sequence = -1;
  let question = -1;
  let colon = -1;
  let depth = 0;
  let shortCircuit = -1;
  for (const at of siblings(syntax, start, end)) {
    const char = syntax.code[at];
    if (char === ",") sequence = at;
    if (char === "?" && syntax.code[at - 1] !== "?" && !/^[?.]/.test(syntax.code[at + 1] ?? "")) {
      if (question === -1) question = at;
      depth++;
    }
    if (char === ":" && depth > 0 && --depth === 0 && colon === -1) colon = at;
    if (shortCircuit === -1 && /^(?:&&|\|\||\?\?)/.test(syntax.code.slice(at, at + 2))) shortCircuit = at;
  }
  if (sequence >= 0) return tree(sequence + 1, end);
  if (question >= 0) return colon < 0 ? false : every([tree(question + 1, colon), tree(colon + 1, end)]);
  if (shortCircuit >= 0) return every([tree(start, shortCircuit), tree(shortCircuit + 2, end)]);

  const builder = builders.get(start);
  if (builder?.end === end) {
    return builder.shell || some(builder.children.map(([a, b]) => tree(a, b)));
  }
  const ref = call(start, end);
  return ref ? { call: ref } : false;
}

interface Flow {
  readonly next: number;
  readonly fallsThrough: boolean;
  readonly exits: ShellPath[];
}

/** Every branch must return a proven tree, including the implicit empty return. */
export function returnedShell(
  syntax: Syntax, body: number, end: number, builders: ReadonlyMap<number, RenderBuilder>,
  call: (start: number, end: number) => string | undefined,
): ShellPath {
  const tree = (a: number, b: number) => returnedTree(syntax, [a, b], builders, call);
  if (syntax.code[body] !== "{") return tree(body, end);

  function block(start: number, close: number): Flow {
    const exits: ShellPath[] = [];
    for (let at = syntax.skip(start); at < close;) {
      const result = statement(at, close);
      exits.push(...result.exits);
      if (!result.fallsThrough || result.next <= at) return { next: close + 1, fallsThrough: false, exits };
      at = syntax.skip(result.next);
    }
    return { next: close + 1, fallsThrough: true, exits };
  }

  function statement(at: number, limit: number): Flow {
    const rest = syntax.code.slice(at, limit);
    const invalid = { next: limit, fallsThrough: false, exits: [false] };
    if (rest.startsWith("{")) {
      const close = syntax.pairs.get(at);
      return close === undefined ? invalid : block(at + 1, close);
    }
    if (/^if\s*\(/.test(rest)) {
      const condition = syntax.pairs.get(syntax.skip(at + 2));
      if (condition === undefined) return invalid;
      const yes = statement(syntax.skip(condition + 1), limit);
      const after = syntax.skip(yes.next);
      if (!/^else\b/.test(syntax.code.slice(after))) return { ...yes, fallsThrough: true };
      const no = statement(syntax.skip(after + 4), limit);
      return { next: no.next, fallsThrough: yes.fallsThrough || no.fallsThrough, exits: [...yes.exits, ...no.exits] };
    }
    if (/^return\b/.test(rest)) {
      const value = syntax.skip(at + 6);
      const stop = Math.min(syntax.end(value), limit);
      const result = syntax.code.slice(at + 6, value).includes("\n") ? false : tree(value, stop);
      return { next: stop + +(syntax.code[stop] === ";"), fallsThrough: false, exits: [result] };
    }
    if (/^(?:throw|switch|try|while|for|do|break|continue|with)\b/.test(rest)) return invalid;

    // A simple initialization or expression does not decide the returned
    // value. Never skip an unsupported statement containing a view return.
    const stop = Math.min(syntax.end(at), limit);
    for (const token of siblings(syntax, at, stop)) {
      if (/^[\w$]$/.test(syntax.code[token - 1] ?? "")) continue;
      if (/^return\b/.test(syntax.code.slice(token, token + 7))) return invalid;
    }
    return { next: stop + 1, fallsThrough: true, exits: [] };
  }

  const flow = block(body + 1, end);
  return !flow.fallsThrough && every(flow.exits);
}
