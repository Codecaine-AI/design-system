// Recognize the Effect UI builder forms used by app shells. Keep this separate
// from the legacy JSX check: an import alone says nothing about what renders.
import { lexJs } from "../../scan-literals";
import { importBindings, isPageFile, moduleBindings, type ModuleGraph } from "./modules";
import { readText } from "./workspace";
import { argumentsIn, returnedShell, shellSources, type Range, type RenderBuilder, type ShellPath } from "./effect-shell-paths";

const HTML = "@effect/ui/html";
const ID = String.raw`[a-zA-Z_$][\w$]*`;
const REF = String.raw`${ID}(?:\s*\.\s*${ID})?`;
const escape = (name: string) => name.replace(/\$/g, "\\$");

class Syntax {
  readonly code: string;
  readonly pairs = new Map<number, number>();
  readonly outer: Int32Array;
  readonly functionBodies = new Map<number, { start: number; end: number; name: string | undefined; parameter: string | undefined; generator: boolean }>();
  private readonly shadows: Array<{ names: Set<string>; range: Range }> = [];
  private controls: Range[] | undefined;

  constructor(readonly source: string) {
    this.outer = new Int32Array(source.length);
    const { text, inStr } = lexJs(source);
    this.code = text.split("").map((char, at) => inStr[at] && char !== "\n" ? " " : char).join("");
    const stack: number[] = [];
    for (let at = 0; at < text.length; at++) {
      this.outer[at] = stack.at(-1) ?? -1;
      if (inStr[at]) continue;
      const char = text[at]!;
      if ("({[".includes(char)) stack.push(at);
      else if (")}]".includes(char)) {
        const open = stack.pop();
        if (open !== undefined && "({[".indexOf(text[open]!) === ")}]".indexOf(char)) {
          this.pairs.set(open, at);
          this.pairs.set(at, open);
        }
      }
    }

    // Functions introduce bindings even when nested inside a builder's children.
    for (const m of this.code.matchAll(/=>/g)) {
      const head = this.code.slice(0, m.index).trimEnd();
      const open = this.pairs.get(head.length - 1);
      const parameters = head.endsWith(")") && open !== undefined
        ? this.code.slice(open + 1, head.length - 1)
        : head.match(new RegExp(`${ID}$`))?.[0] ?? "";
      const parameterStart = open ?? head.length - parameters.length;
      const declaration = this.code.slice(0, parameterStart).match(/\bconst\s+([\w$]+)\s*=\s*(?:async\s+)?$/);
      this.recordFunction(parameters, this.skip(m.index + 2), parameterStart, declaration?.[1], false);
    }
    for (const [open, close] of this.pairs) {
      if (this.code[open] !== "(") continue;
      const before = this.code.slice(0, open).trimEnd();
      const declaration = before.match(/\bfunction\s*(\*)?\s*([\w$]+)?(?:<[^<>\n]+>)?$/);
      let body = this.skip(close + 1);
      if (declaration && this.code[body] === ":") {
        const annotation = /^:\s*[\w$.]+(?:\s*<[^{}\n]*>)?\s*(?=\{)/.exec(this.code.slice(body));
        if (annotation) body += annotation[0].length;
      }
      if (this.code[body] !== "{") continue;
      const method = before.match(new RegExp(`${ID}$`))?.[0];
      if (!declaration && method && /^(if|for|while|switch|with|catch)$/.test(method)) continue;
      this.recordFunction(this.code.slice(open + 1, close), body, declaration?.index ?? open, declaration?.[2], !!declaration?.[1]);
    }
    for (const m of this.code.matchAll(/(?<![\w$.])(?:const|let|var|function|class)\s+([\w$]+|[\[{])/g)) {
      const block = this.outer[m.index]!;
      if (block < 0 || this.code[block] !== "{") continue;
      const name = m[1]!;
      const binding = m.index + m[0].length - name.length;
      const close = this.pairs.get(binding);
      this.recordShadow(close === undefined ? name : this.code.slice(binding + 1, close), block);
    }
  }

  private recordFunction(parameters: string, body: number, start: number, name: string | undefined, generator: boolean): void {
    const end = this.code[body] === "{" ? this.pairs.get(body) : this.end(body);
    const parameter = parameters.trimStart().match(new RegExp(`^${ID}`))?.[0];
    if (end !== undefined) this.functionBodies.set(body, { start, end, name, parameter, generator });
    this.recordShadow(parameters, body);
  }

  functionAt(at: number): number | undefined {
    let nearest: number | undefined;
    for (const [body, fn] of this.functionBodies) {
      if (body <= at && at < fn.end && (nearest === undefined || nearest < body)) nearest = body;
    }
    return nearest;
  }

  returnsFrom(at: number, body: number): boolean {
    for (let open = this.outer[at]!; open >= body; open = this.outer[open]!) {
      if (open === body) return true;
      if (this.functionBodies.has(open)) return false;
    }
    return false;
  }

  private recordShadow(bindings: string, start: number): void {
    const names = new Set(bindings.match(/[a-zA-Z_$][\w$]*/g));
    if (names.size) this.shadows.push({ names, range: [start, (this.code[start] === "{" ? this.pairs.get(start) : undefined) ?? this.end(start)] });
  }

  skip(start: number): number {
    while (start < this.code.length && /\s/.test(this.code[start]!)) start++;
    return start;
  }

  private continuesLine(line: number, start: number): boolean {
    const before = this.code.slice(start, line).trimEnd().at(-1) ?? "";
    const after = this.code[this.skip(line + 1)] ?? "";
    return /[?:+&|.=]/.test(before) || /[?:+&|.]/.test(after);
  }

  end(start: number): number {
    for (let i = start; i < this.code.length; i++) {
      const char = this.code[i]!;
      if (",;)}]".includes(char)) return i;
      if (char === "\n" && !this.continuesLine(i, start)) return i;
      if ("({[".includes(char)) i = this.pairs.get(i) ?? i;
    }
    return this.code.length;
  }

  /** Ranges controlled by a statement, including bodies without braces. */
  private controlRanges(): Range[] {
    const ranges: Range[] = [];
    const keyword = /(?<![\w$.])(?:if|else|switch|try|catch|finally|for|while|do|with)\b/g;
    for (const match of this.code.matchAll(keyword)) {
      const word = match[0];
      let body = this.skip(match.index + word.length);
      if (word === "for" && this.code.startsWith("await", body)) body = this.skip(body + "await".length);
      if (/^(if|switch|for|while|with)$/.test(word) || (word === "catch" && this.code[body] === "(")) {
        const test = this.code[body] === "(" ? this.pairs.get(body) : undefined;
        if (test === undefined) continue;
        body = this.skip(test + 1);
      } else if (word !== "else" && word !== "do" && this.code[body] !== "{") continue;
      if (/[:;,]/.test(this.code[body] ?? "")) continue;
      const end = this.code[body] === "{" ? this.pairs.get(body) : this.end(body);
      if (end !== undefined) ranges.push([match.index, end]);
    }
    return ranges;
  }

  private conditionalExpression(at: number, floor: number): boolean {
    // Scan sibling tokens and then repeat in each enclosing expression. A
    // conditional value inside a sibling argument cannot guard this site.
    let start = at;
    for (let i = at - 1; i >= floor; i--) {
      const char = this.code[i]!;
      if (",;".includes(char) || (char === "\n" && !this.continuesLine(i, floor))) break;
      if (")}]".includes(char)) i = this.pairs.get(i) ?? i;
      start = i;
    }
    const end = this.end(start);
    for (let i = start; i < end; i++) {
      const char = this.code[i]!;
      if ("({[".includes(char)) i = this.pairs.get(i) ?? i;
      else if (char === "?" || this.code.startsWith("&&", i) || this.code.startsWith("||", i)) return true;
    }
    return false;
  }

  unconditionalAt(at: number): boolean {
    this.controls ??= this.controlRanges();
    if (this.controls.some(([start, end]) => start <= at && at < end)) return false;
    for (const [body, fn] of this.functionBodies) if (fn.start <= at && at < body) return false;

    const owner = this.functionAt(at);
    const floor = owner === undefined ? 0 : owner + (this.code[owner] === "{" ? 1 : 0);
    for (const exit of this.code.slice(floor, at).matchAll(/(?<![\w$.])(?:return|throw)(?=\s|[;}(])/g)) {
      const offset = floor + exit.index;
      if (this.functionAt(offset) !== owner) continue;
      const after = offset + exit[0].length;
      const value = this.skip(after);
      const earlier = this.code.slice(after, value).includes("\n") || this.end(value) <= at;
      if (earlier) return false;
    }
    for (let child = at; child >= floor; child = this.outer[child]!) {
      const parent = this.outer[child]!;
      if (this.conditionalExpression(child, Math.max(floor, parent + 1))) return false;
    }
    return true;
  }

  unshadowed(name: string, at: number, boundAfter = -1): boolean {
    return !this.shadows.some(({ names, range: [start, end] }) =>
      start > boundAfter && start <= at && at < end && names.has(name));
  }
}

export interface EffectView {
  readonly builderArguments: Range[];
  readonly classArguments: Range[];
}

interface ComponentView {
  readonly mountable: boolean;
  readonly view: EffectView;
  readonly local: string | undefined;
  readonly exports: Set<string>;
  readonly children: string[];
  readonly root: ShellPath;
}

function valueNames(source: string, bindings: ReturnType<typeof importBindings>, spec: string, name: string): string[] {
  return bindings.filter((b) => b.spec === spec && source.startsWith("import", b.index)).flatMap((b) =>
    b.names.flatMap((n) => n.imported === name ? [n.local] : n.imported === "*" ? [`${n.local}.${name}`] : []));
}

function member(syntax: Syntax, start: number, receiver: string, method: string): RegExpExecArray | null {
  const target = receiver.split(".").map(escape).join(String.raw`\s*\.\s*`);
  const pattern = new RegExp(`${target}\\s*\\.\\s*${method}\\s*\\(`, "y");
  pattern.lastIndex = start;
  return syntax.unshadowed(receiver.split(".")[0]!, start) ? pattern.exec(syntax.code) : null;
}

const TAGS = "a|aside|button|div|h[1-6]|header|hr|main|nav|p|path|section|span|svg";
const BUILDER_METHODS = /^(attrs?|children|class|id|key|on|onMount)$/;
const BUILDER_CALL = /^\s*\.\s*([\w$]+)\s*(?:<[^<>\n]*(?:<[^<>\n]*>[^<>\n]*)*>\s*)?\(/;

/** Class values of Effect element builders and the calls that accept their children. */
function viewBuilders(syntax: Syntax, parameter: string, usesParameter: (at: number) => boolean, fluent: boolean, typed: boolean) {
  const opens = new Set<number>();
  const trees = new Map<number, RenderBuilder>();
  const classArguments: Array<{ builder: number; range: Range }> = [];
  const builders = new RegExp(`(?<![\\w$.])${escape(parameter)}\\s*\\.\\s*(?:${TAGS})(?![\\w$])`, "g");
  for (const base of syntax.code.matchAll(builders)) {
    if (!usesParameter(base.index)) continue;
    let at = base.index + base[0].length;
    const children: Range[] = [];
    let shell = false;
    const args = syntax.skip(at);
    const closeArgs = syntax.pairs.get(args);
    if (syntax.code[args] === "(" && closeArgs !== undefined) {
      opens.add(args);
      children.push(...argumentsIn(syntax, args, closeArgs));
      at = closeArgs + 1;
    }
    for (;;) {
      const chain = BUILDER_CALL.exec(syntax.code.slice(at));
      if (!chain || !BUILDER_METHODS.test(chain[1]!)) break;
      const open = at + chain[0].length - 1;
      const close = syntax.pairs.get(open);
      if (close === undefined) break;
      if (chain[1] === "children") {
        opens.add(open);
        children.push(...argumentsIn(syntax, open, close));
      }
      if (typed) {
        const ranges = chain[1] === "class" && fluent
          ? [[open + 1, close] satisfies Range]
          : builderClassAttributes(syntax, chain[1]!, open, close);
        for (const range of ranges) classArguments.push({ builder: base.index, range });
        shell = shellClassAfter(syntax, chain[1]!, open, close, ranges, shell, fluent);
      }
      at = close + 1;
    }
    trees.set(base.index, { end: at, children, shell });
  }
  return { opens, classArguments, trees };
}

function stringLiteral(syntax: Syntax, [start, end]: Range): string | undefined {
  return /^(["'`])([^"'`\\$]*)\1$/.exec(syntax.source.slice(start, end).trim())?.[2];
}

function shellClassAfter(
  syntax: Syntax, method: string, open: number, close: number, ranges: Range[], current: boolean, fluent: boolean,
): boolean {
  const shellToken = (range: Range) => stringLiteral(syntax, range)?.split(/\s+/).includes("ds-shell") === true;
  if (method === "class") return current || (fluent && argumentsIn(syntax, open, close).some(shellToken));
  if (method === "attr") {
    const [key, value] = argumentsIn(syntax, open, close);
    const attribute = key && stringLiteral(syntax, key);
    if (attribute === undefined) return false;
    return attribute === "class" ? !!value && shellToken(value) : current;
  }
  if (method !== "attrs") return current;
  const object = syntax.skip(open + 1);
  const end = syntax.pairs.get(object);
  if (syntax.code[object] !== "{" || end === undefined || syntax.skip(end + 1) !== close) return false;
  if (argumentsIn(syntax, object, end).some(([start]) => /^(?:\.\.\.|\[)/.test(syntax.code.slice(syntax.skip(start))))) return false;
  const last = ranges.at(-1);
  return last ? shellToken(last) : current;
}

function builderClassAttributes(syntax: Syntax, method: string, open: number, close: number): Range[] {
  if (method === "attr") {
    const key = /^\s*(["'])class\1\s*,/.exec(syntax.source.slice(open + 1, close));
    return key ? [[open + 1 + key[0].length, close]] : [];
  }
  const object = syntax.skip(open + 1);
  if (method !== "attrs" || syntax.code[object] !== "{") return [];
  const ranges: Range[] = [];
  const objectEnd = syntax.pairs.get(object) ?? object;
  for (const key of syntax.source.slice(object + 1, objectEnd).matchAll(/(?:^|[,{}])\s*(?:class|(["'])class\1)\s*:\s*/g)) {
    const value = object + 1 + key.index + key[0].length;
    if (syntax.outer[value] === object) ranges.push([value, syntax.end(value)]);
  }
  return ranges;
}

function returnsIn(syntax: Syntax, body: number, end: number): Range[] {
  if (syntax.code[body] !== "{") return [[body, end]];
  return [...syntax.code.slice(body + 1, end).matchAll(/\breturn[ \t]+/g)].flatMap((ret): Range[] => {
    const at = body + 1 + ret.index;
    const start = at + ret[0].length;
    return syntax.returnsFrom(at, body) ? [[start, syntax.end(start)]] : [];
  });
}

function inChildren(syntax: Syntax, at: number, start: number, allowed: Set<number>): boolean {
  for (let open = syntax.outer[at]!; open >= start; open = syntax.outer[open]!) {
    if (syntax.code[open] === "[") continue;
    if (syntax.code[open] === "{") {
      const fn = syntax.functionBodies.get(open);
      const args = syntax.outer[open]!;
      if (!fn || !isIteration(syntax, args) || !returnsIn(syntax, open, fn.end).some(([a, b]) => a <= at && at < b)) return false;
      continue;
    }
    if (!allowed.has(open) && !isIteration(syntax, open) && /[\w$)\]]$/.test(syntax.code.slice(start, open).trimEnd())) return false;
  }
  return true;
}

function isIteration(syntax: Syntax, open: number): boolean {
  return open >= 0 && syntax.code[open] === "(" && /\.\s*(?:map|flatMap)\s*$/.test(syntax.code.slice(0, open));
}

function renderBody(syntax: Syntax, parameter: string, body: number, end: number, fluent: boolean, typed = true) {
  const returned = returnsIn(syntax, body, end);
  const usesParameter = (at: number) => body <= at && at < end && syntax.unshadowed(parameter, at, body);
  const { opens, classArguments, trees } = viewBuilders(syntax, parameter, usesParameter, fluent, typed);
  const renderedAt = (at: number) =>
    returned.some(([start, stop]) => start <= at && at < stop && inChildren(syntax, at, start, opens));
  const view: EffectView = {
    builderArguments: classArguments.map(({ range }) => range),
    classArguments: classArguments.flatMap(({ builder, range }) => renderedAt(builder) ? [range] : []),
  };
  const children: string[] = [];
  const builderCall = `(${REF})\\s*\\(\\s*${escape(parameter)}\\s*(?=[,)])`;
  const calls = new RegExp(`(?<![\\w$.])${builderCall}`, "g");
  const isChild = (at: number, match: string) => usesParameter(at) && syntax.unshadowed(match.split(".")[0]!, at);
  for (const child of syntax.code.slice(body, end).matchAll(calls)) {
    const ref = child[1]!.replace(/\s/g, "");
    const at = body + child.index;
    if (isChild(at, ref) && renderedAt(at)) children.push(ref);
  }
  const startCall = new RegExp(`^${builderCall}`);
  const root = returnedShell(syntax, body, end, trees, (start, stop) => {
    const call = startCall.exec(syntax.code.slice(start, stop));
    if (!call || syntax.pairs.get(syntax.code.indexOf("(", start)) !== stop - 1) return undefined;
    const ref = call[1]!.replace(/\s/g, "");
    return isChild(start, ref) ? ref : undefined;
  });
  return { view, children, root };
}

/** Component.provide preserves the component passed to the mount. */
function componentExpression(syntax: Syntax, end: number, componentNames: string[]): boolean {
  const tail = /^\s*\.\s*pipe\s*\(/.exec(syntax.code.slice(end));
  if (tail) {
    const open = end + tail[0].length - 1;
    const stage = syntax.skip(open + 1);
    const close = syntax.pairs.get(open);
    if (close === undefined || !componentNames.some((name) => {
      const provide = member(syntax, stage, name, "provide");
      const provided = provide ? syntax.pairs.get(stage + provide[0].length - 1) : undefined;
      return provided !== undefined && syntax.skip(provided + 1) === close;
    })) return false;
    end = close + 1;
  }
  return syntax.code.slice(end, syntax.end(end)).trim() === "";
}

function componentViews(syntax: Syntax, html: string[], componentNames: string[]): ComponentView[] {
  const { code, pairs, outer } = syntax;
  const definitions = new Set<string>();
  const makes = new Map<number, number>();

  for (const m of code.matchAll(/(?<![\w$.])[\w$]+/g)) {
    for (const name of html) {
      const call = member(syntax, m.index, name, "component");
      if (!call) continue;
      const close = pairs.get(m.index + call[0].length - 1);
      if (close === undefined) continue;
      const next = /^\s*\.\s*make\s*\(/.exec(code.slice(close + 1));
      makes.set(next ? close + next[0].length : m.index + call[0].length - 1, m.index);
      const declaration = code.slice(0, m.index).match(/\bconst\s+([\w$]+)\s*=\s*$/);
      if (outer[m.index] === -1 && declaration && code.slice(close + 1, syntax.end(close + 1)).trim() === "") {
        definitions.add(declaration[1]!);
      }
    }
  }
  for (const name of definitions) {
    const pattern = new RegExp(`(?<![\\w$.])${escape(name)}\\s*\\.\\s*make\\s*\\(`, "g");
    for (const m of code.matchAll(pattern)) {
      if (syntax.unshadowed(name, m.index)) makes.set(m.index + m[0].length - 1, m.index);
    }
  }

  const components: ComponentView[] = [];
  for (const [call, expression] of makes) {
    const object = syntax.skip(call + 1);
    if (code[object] !== "{") continue;
    const endObject = pairs.get(object);
    if (endObject === undefined) continue;
    const fields = argumentsIn(syntax, object, endObject);
    const stableView = !fields.some(([start]) => /^(?:\.\.\.|\[)/.test(code.slice(syntax.skip(start))))
      && fields.filter(([start, stop]) => /^(?:(?:get|set|async)\s+)?(?:view|render|(["'])(?:view|render)\1)(?=\s*[:(]|\s*$)/
        .test(syntax.source.slice(syntax.skip(start), stop))).length === 1;
    const property = /\b(?:view|render)\s*(?::\s*(?:function\s*)?)?/g;
    property.lastIndex = object + 1;
    for (const m of code.matchAll(property)) {
      if (m.index >= endObject) break;
      if (outer[m.index] !== object || !/[{,]\s*$/.test(code.slice(object, m.index))) continue;
      let body = m.index + m[0].length;
      let parameter = "";
      if (code[body] === "(") {
        const end = pairs.get(body);
        if (end === undefined) continue;
        parameter = code.slice(body + 1, end).trimStart().match(new RegExp(`^${ID}`))?.[0] ?? "";
        body = syntax.skip(end + 1);
      } else {
        parameter = code.slice(body).match(new RegExp(`^${ID}`))?.[0] ?? "";
        body = syntax.skip(body + parameter.length);
      }
      const arrow = code.startsWith("=>", body);
      if (arrow) body = syntax.skip(body + 2);
      else if (code[body] !== "{") continue;
      if (!parameter) continue;
      const end = code[body] === "{" ? pairs.get(body) : syntax.end(body);
      if (end === undefined) continue;
      const prefix = code.slice(0, expression);
      const declaration = prefix.match(/\b(export\s+)?const\s+([\w$]+)\s*=\s*$/);
      const callEnd = pairs.get(call);
      const declaresComponent = stableView && callEnd !== undefined && outer[expression] === -1
        && componentExpression(syntax, callEnd + 1, componentNames);
      const local = declaresComponent ? declaration?.[2] : undefined;
      const exported = local ? exportedNames(syntax, local, declaration?.[1] ? local : undefined) : new Set<string>();
      if (declaresComponent && /\bexport\s+default\s*$/.test(prefix)) exported.add("default");
      components.push({ ...renderBody(syntax, parameter, body, end, true), mountable: true, local, exports: exported });
    }
  }
  return components;
}

function exportedNames(syntax: Syntax, local: string, declared?: string): Set<string> {
  const names = new Set(declared ? [declared] : []);
  for (const statement of syntax.code.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from\b)/g)) {
    for (const item of statement[1]!.split(",")) {
      const [original, alias] = item.trim().split(/\s+as\s+/);
      if (original === local) names.add(alias ?? local);
    }
  }
  if (new RegExp(`\\bexport\\s+default\\s+${escape(local)}(?![\\w$.])`).test(syntax.code)) names.add("default");
  return names;
}

/** A stateless view helper can receive the live builder as its first argument. */
function viewHelpers(syntax: Syntax, includeDelegates: boolean): ComponentView[] {
  const htmlTypes = new Set<string>();
  for (const statement of syntax.source.matchAll(/\bimport\s+(?:type\s+)?\{([^}]+)\}\s*from\s*(["'])@effect\/ui\/html\2/g)) {
    if (!syntax.code.startsWith("import", statement.index)) continue;
    for (const item of statement[1]!.split(",")) {
      const match = /^(?:type\s+)?Html(?:\s+as\s+([\w$]+))?$/.exec(item.trim());
      if (match) htmlTypes.add(match[1] ?? "Html");
    }
  }
  if (!htmlTypes.size && !includeDelegates) return [];
  const out: ComponentView[] = [];
  for (const [body, fn] of syntax.functionBodies) {
    if (!fn.name || !fn.parameter || fn.generator || syntax.outer[fn.start] !== -1) continue;
    const annotation = syntax.code.slice(fn.start, body).match(/\(\s*[\w$]+\s*:\s*([\w$]+)\s*\.\s*H\s*</);
    const typed = !!annotation && htmlTypes.has(annotation[1]!);
    if (!typed && !includeDelegates) continue;
    const prefix = syntax.code.slice(0, fn.start);
    const declared = /\bexport\s+default\s*$/.test(prefix) ? "default" :
      /\bexport\s+(?:const\s+[\w$]+\s*=\s*)?$/.test(prefix) ? fn.name : undefined;
    out.push({
      ...renderBody(syntax, fn.parameter, body, fn.end, false, typed),
      mountable: false,
      local: fn.name,
      exports: exportedNames(syntax, fn.name, declared),
    });
  }
  return out;
}

function moduleViews(source: string, syntax: Syntax, bindings: ReturnType<typeof importBindings>, includeDelegates = false): ComponentView[] {
  const html = valueNames(source, bindings, HTML, "Html");
  const component = valueNames(source, bindings, "@effect/ui", "Component");
  return [...componentViews(syntax, html, component), ...viewHelpers(syntax, includeDelegates)];
}

export function effectViews(source: string): EffectView[] {
  if (!source.includes(HTML)) return [];
  return moduleViews(source, new Syntax(source), importBindings(source)).map(({ view }) => view);
}

const RUN = "run(?:Fork|Promise(?:Exit)?|Sync(?:Exit)?|Callback|Main)";
const PROVIDE = "provide(?:Merge)?";

function matchesMember(syntax: Syntax, ref: string, at: number, names: string[], methods: string): boolean {
  return names.some((name) => {
    const match = new RegExp(`^${escape(name)}\\.(?:${methods})$`).test(ref);
    return match && syntax.unshadowed(name.split(".")[0]!, at);
  });
}

interface Site {
  readonly range: Range;
  readonly runtime: Execution;
}

interface Execution {
  executes(at: number): boolean;
  consumes(start: number, end: number): boolean;
}

function importedMembers(source: string, bindings: ReturnType<typeof importBindings>, spec: string, name: string): string[] {
  const namespace = bindings.filter((binding) => binding.spec === `${spec}/${name}` && source.startsWith("import", binding.index))
    .flatMap((binding) => binding.names.filter((binding) => binding.imported === "*").map((binding) => binding.local));
  return [...valueNames(source, bindings, spec, name), ...namespace];
}

function referenceSites(syntax: Syntax, name: string, calls: boolean): Range[] {
  const ref = name.split(".").map(escape).join(String.raw`\s*\.\s*`);
  const references = new RegExp(`(?<![\\w$.])${ref}(?![\\w$.])${calls ? "\\s*\\(" : ""}`, "g");
  return [...syntax.code.matchAll(references)].flatMap((match): Range[] => {
    const prefix = syntax.code.slice(0, match.index);
    if (/\.\s*$/.test(prefix) || !syntax.unshadowed(name.split(".")[0]!, match.index)) return [];
    const end = match.index + match[0].length;
    if (!calls) return [[match.index, end]];
    const close = syntax.pairs.get(end - 1);
    if (close === undefined || /\bfunction\s*\*?\s*$/.test(prefix)
      || syntax.functionBodies.has(syntax.skip(close + 1))) return [];
    return [[match.index, close + 1]];
  });
}

/** Follow a mounted layer to its consumer, and the consumer to module execution. */
function moduleExecution(
  syntax: Syntax, bindings: ReturnType<typeof importBindings>,
  importedSites: (exports: Set<string>, calls: boolean) => Site[],
): Execution {
  const { code, pairs, outer, source } = syntax;
  const effects = importedMembers(source, bindings, "effect", "Effect");
  const layers = importedMembers(source, bindings, "effect", "Layer");
  const runners = [...effects,
    ...importedMembers(source, bindings, "@effect/platform-bun", "BunRuntime"),
    ...importedMembers(source, bindings, "@effect/platform-node", "NodeRuntime"),
  ];
  const seen = new Set<string>();
  const isRun = (ref: string, at: number) => matchesMember(syntax, ref, at, runners, RUN);
  const isLayer = (ref: string, at: number, methods: string) => matchesMember(syntax, ref, at, layers, methods);

  function callers(body: number): Site[] {
    const fn = syntax.functionBodies.get(body);
    if (!fn || fn.generator) return [];
    const group = outer[fn.start]!;
    if (code[group] === "(" && syntax.skip(group + 1) === fn.start) {
      const close = pairs.get(group);
      const call = close === undefined ? -1 : syntax.skip(close + 1);
      if (code[call] === "(" && syntax.skip(fn.end + (code[body] === "{" ? 1 : 0)) === close) {
        const end = pairs.get(call);
        if (end !== undefined) return [{ range: [group, end + 1], runtime }];
      }
    }
    if (!fn.name || group !== -1) return [];
    const local = referenceSites(syntax, fn.name, true).map((range) => ({ range, runtime }));
    const prefix = code.slice(0, fn.start);
    const declared = /\bexport\s+default\s*$/.test(prefix) ? "default" :
      /\bexport\s+(?:const\s+[\w$]+\s*=\s*(?:async\s+)?)?$/.test(prefix) ? fn.name : undefined;
    return [...local, ...importedSites(exportedNames(syntax, fn.name, declared), true)];
  }

  function factory(body: number): Range | undefined {
    const fn = syntax.functionBodies.get(body);
    if (!fn) return undefined;
    const open = outer[fn.start]!;
    const close = pairs.get(open);
    const callee = code.slice(0, open).match(new RegExp(`(?<![\\w$.])(${REF})\\s*$`));
    if (close === undefined || !callee || syntax.skip(open + 1) !== fn.start) return undefined;
    const ref = callee[1]!.replace(/\s/g, "");
    const isEffect = matchesMember(syntax, ref, callee.index!, effects, "gen|suspend|sync|promise|tryPromise");
    const isLayer = matchesMember(syntax, ref, callee.index!, layers, "unwrap");
    return isEffect || isLayer ? [callee.index!, close + 1] : undefined;
  }

  const checking = new Set<number>();
  function executes(at: number): boolean {
    if (!syntax.unconditionalAt(at)) return false;
    const body = syntax.functionAt(at);
    if (body === undefined) return true;
    if (checking.has(body)) return false;
    checking.add(body);
    const delayed = factory(body);
    const result = delayed ? used(...delayed) : callers(body).some(({ runtime, range: [call] }) => runtime.executes(call));
    checking.delete(body);
    return result;
  }

  function used(start: number, end: number): boolean {
    if (!syntax.unconditionalAt(start)) return false;
    const key = `${start}:${end}`;
    if (seen.has(key)) return false;
    seen.add(key);
    const result = consume(start, end);
    seen.delete(key);
    return result;
  }

  function consume(start: number, end: number): boolean {
    const pipe = /^\s*\.\s*pipe\s*\(/.exec(code.slice(end));
    if (pipe) {
      const open = end + pipe[0].length - 1;
      const close = pairs.get(open);
      if (close === undefined) return false;
      for (let at = syntax.skip(open + 1); at < close; at = syntax.skip(syntax.end(at) + 1)) {
        const stage = code.slice(at, syntax.end(at));
        const ref = stage.match(new RegExp(`^${REF}`))?.[0]?.replace(/\s/g, "");
        if (ref && isRun(ref, at) && stage.trim().replace(/\s/g, "") === ref) return executes(at);
        if (!ref || !isLayer(ref, at, `launch|${PROVIDE}`)) return false;
      }
      return used(start, close + 1);
    }

    const prefix = code.slice(0, start);
    if (code.slice(end, syntax.end(end)).trim() !== "") return false;
    const transfer = /(?<![\w$.])(?:(return)[ \t]+|(yield)\s*\*?\s*|=>\s*)$/.exec(prefix);
    if (transfer) {
      const body = syntax.functionAt(start);
      if (body === undefined) return false;
      const delayed = factory(body);
      if (delayed) return used(...delayed);
      if (transfer[2]) return false;
      return callers(body).some(({ runtime, range }) => runtime.consumes(...range));
    }

    const declaration = prefix.match(/\bconst\s+([\w$]+)\s*=\s*$/);
    if (declaration) {
      const name = declaration[1]!;
      const block = outer[start]!;
      const limit = block === -1 ? code.length : pairs.get(block) ?? code.length;
      const references = new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$.])`, "g");
      references.lastIndex = end;
      for (const ref of code.matchAll(references)) {
        if (ref.index >= limit) break;
        if (syntax.unshadowed(name, ref.index, block) && used(ref.index, ref.index + ref[0].length)) return true;
      }
      if (block === -1) {
        const declared = /\bexport\s+const\s+[\w$]+\s*=\s*$/.test(prefix) ? name : undefined;
        if (importedSites(exportedNames(syntax, name, declared), false).some(({ runtime, range }) => runtime.consumes(...range))) return true;
      }
    }

    const open = outer[start]!;
    if (code[open] !== "(") return false;
    const close = pairs.get(open);
    const callee = code.slice(0, open).match(new RegExp(`(?<![\\w$.])(${REF})\\s*$`));
    // The expression has to be a whole argument, rather than a discarded
    // operand or a property of a value passed to the call.
    if (close === undefined || !/[,(]\s*$/.test(prefix)) return false;
    if (!callee || /^(return|yield)$/.test(callee[1]!)) {
      return syntax.skip(open + 1) === start && syntax.skip(end) === close && used(open, close + 1);
    }
    const ref = callee[1]!.replace(/\s/g, "");
    if (isRun(ref, callee.index!)) return executes(callee.index!);
    if (isLayer(ref, callee.index!, "launch|unwrap")) return used(callee.index!, close + 1);
    if (!isLayer(ref, callee.index!, PROVIDE)) return false;
    if ((outer[callee.index!] ?? -1) >= 0 && /\.\s*pipe\s*\(\s*$/.test(code.slice(0, callee.index))) {
      const pipeOpen = outer[callee.index!]!;
      const pipeClose = pairs.get(pipeOpen);
      // In a curried provide stage the enclosing pipeline carries the layer.
      // Only a run stage or a returned/yielded pipeline consumes that layer.
      if (pipeClose === undefined) return false;
      const stage = code.slice(close + 1, pipeClose).match(new RegExp(`^\\s*,\\s*(${REF})\\s*$`));
      if (stage && isRun(stage[1]!.replace(/\s/g, ""), close + 1)) return executes(close + 1);
      const receiver = code.slice(0, pipeOpen).match(new RegExp(`(?<![\\w$.])${REF}\\s*\\.\\s*pipe\\s*$`));
      return receiver?.index !== undefined && used(receiver.index, pipeClose + 1);
    }
    return used(callee.index!, close + 1);
  }

  const runtime = { executes, consumes: used };
  return runtime;
}

interface EffectModule {
  readonly file: string;
  readonly bindings: ReturnType<typeof importBindings>;
  readonly components: ComponentView[];
}

function mountCalls(syntax: Syntax, hosts: string[], runtime: Execution): string[] {
  const mounts: string[] = [];
  for (const m of syntax.code.matchAll(/(?<![\w$.])[\w$]+/g)) {
    for (const host of hosts) {
      const call = member(syntax, m.index, host, "mount");
      if (!call) continue;
      const open = m.index + call[0].length - 1;
      const end = syntax.pairs.get(open);
      const component = syntax.code.slice(open + 1).match(new RegExp(`^\\s*(${REF})\\s*,`));
      if (end === undefined || !component) continue;
      const ref = component[1]!.replace(/\s/g, "");
      if (syntax.unshadowed(ref.split(".")[0]!, m.index) && runtime.consumes(m.index, end + 1)) mounts.push(ref);
    }
  }
  return mounts;
}

/** Static imports run their module bodies. Lazy routes and dynamic imports do not run at entry. */
function entryModules(graph: ModuleGraph): Set<string> {
  const modules = new Set(graph.roots);
  for (const file of modules) {
    const source = readText(file) ?? "";
    const resolved = graph.resolved.get(file);
    const dependencies = isPageFile(file)
      ? graph.edges.get(file) ?? []
      : moduleBindings(file, source).flatMap((binding) => {
        const target = resolved?.get(binding.spec);
        return target && (source.startsWith("import", binding.index) || source.startsWith("export", binding.index)) ? [target] : [];
      });
    for (const dependency of dependencies) modules.add(dependency);
  }
  return modules;
}

export interface EffectMount {
  readonly views: Map<string, Set<EffectView>>;
  readonly roots: ReadonlySet<string>;
  shellIn(file: string): boolean;
}

/** Collect the view and child bindings separately for each consumed mount. */
export function effectMounts(graph: ModuleGraph): EffectMount[] {
  const modules = new Map<string, EffectModule>();
  const sources = new Map<string, { source: string; bindings: ReturnType<typeof importBindings> }>();
  const runtime = new Map<string, { syntax: Syntax; execution: Execution }>();
  const evaluated = entryModules(graph);
  for (const file of graph.reachable) {
    const source = isPageFile(file) ? null : readText(file);
    if (!source) continue;
    const bindings = importBindings(source).filter((binding) => !binding.routed && (binding.reexports || source.startsWith("import", binding.index)));
    sources.set(file, { source, bindings });
  }

  function moduleFor(file: string): EffectModule | undefined {
    const known = modules.get(file);
    if (known) return known;
    const data = sources.get(file);
    if (!data) return undefined;
    const { source, bindings } = data;
    const result = { file, bindings, components: moduleViews(source, executionFor(file).syntax, bindings, true) };
    modules.set(file, result);
    return result;
  }

  function executionFor(file: string) {
    const known = runtime.get(file);
    if (known) return known;
    const data = sources.get(file)!;
    const syntax = new Syntax(data.source);
    const entry = { syntax, execution: moduleExecution(syntax, data.bindings, (names, calls) => importedSites(file, names, calls)) };
    runtime.set(file, entry);
    return entry;
  }

  function importedSites(file: string, names: Set<string>, calls: boolean, seen = new Set<string>()): Site[] {
    const sites: Site[] = [];
    if (!names.size) return sites;
    for (const name of names) {
      const key = `${file}\0${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const importer of evaluated) {
        const data = sources.get(importer);
        const resolved = graph.resolved.get(importer);
        for (const binding of data?.bindings ?? []) {
          if (resolved?.get(binding.spec) !== file) continue;
          const passed = binding.reexports === "*" ? [name] :
            binding.reexports?.flatMap((item) => item.imported === name ? [item.exported] : []) ?? [];
          sites.push(...importedSites(importer, new Set(passed), calls, seen));
          for (const value of binding.names) {
            const local = value.imported === name ? value.local : value.imported === "*" ? `${value.local}.${name}` : null;
            if (!local) continue;
            const { syntax, execution } = executionFor(importer);
            for (const range of referenceSites(syntax, local, calls)) sites.push({ range, runtime: execution });
          }
        }
      }
    }
    return sites;
  }

  type ResolvedView = { module: EffectModule; component: ComponentView };
  function resolveExport(module: EffectModule, name: string, seen: Set<string>): ResolvedView | undefined {
    const key = `${module.file}\0${name}`;
    if (seen.has(key)) return undefined;
    seen.add(key);
    const component = module.components.find((candidate) => candidate.exports.has(name));
    if (component) return { module, component };
    for (const binding of module.bindings) {
      const remote = destination(module, binding.spec);
      if (!remote) continue;
      const imported = binding.reexports === "*" ? name : binding.reexports?.find((item) => item.exported === name)?.imported;
      if (!imported) continue;
      const result = resolveExport(remote, imported, seen);
      if (result) return result;
    }
    return undefined;
  }

  function destination(module: EffectModule, spec: string): EffectModule | undefined {
    const file = graph.resolved.get(module.file)?.get(spec);
    return file ? moduleFor(file) : undefined;
  }

  function resolveReference(module: EffectModule, ref: string): ResolvedView | undefined {
    const [local, member] = ref.split(".");
    if (!member) {
      const component = module.components.find((candidate) => candidate.local === local);
      if (component) return { module, component };
    }
    for (const binding of module.bindings) {
      const name = binding.names.find((name) => name.local === local);
      if (!name) continue;
      const imported = member && name.imported === "*" ? member : member ? null : name.imported;
      const remote = destination(module, binding.spec);
      if (imported && remote) return resolveExport(remote, imported, new Set());
    }
    return undefined;
  }

  function visit({ module, component }: ResolvedView, rendered: EffectMount["views"]): void {
    const views = rendered.get(module.file) ?? new Set();
    if (views.has(component.view)) return;
    views.add(component.view);
    rendered.set(module.file, views);
    for (const ref of component.children) {
      const child = resolveReference(module, ref);
      if (child) visit(child, rendered);
    }
  }

  const checking = new Set<ComponentView>();
  function provenShells({ module, component }: ResolvedView, required?: string): Set<string> {
    if (checking.has(component)) return new Set();
    checking.add(component);
    const source = required === undefined || module.file === required ? module.file : undefined;
    const proven = shellSources(component.root, source, (ref) => {
      const child = resolveReference(module, ref);
      return child ? provenShells(child, required) : new Set();
    });
    checking.delete(component);
    return proven;
  }

  const mounts: EffectMount[] = [];
  for (const file of evaluated) {
    const data = sources.get(file);
    if (!data) continue;
    const hosts = valueNames(data.source, data.bindings, HTML, "BrowserHost");
    if (!hosts.length) continue;
    const module = moduleFor(file);
    if (!module) continue;
    const { syntax, execution } = executionFor(file);
    for (const ref of mountCalls(syntax, hosts, execution)) {
      const component = resolveReference(module, ref);
      if (!component?.component.mountable) continue;
      const roots = provenShells(component);
      const views: EffectMount["views"] = new Map();
      if (roots.size) visit(component, views);
      mounts.push({ views, roots, shellIn: (file) => roots.has(file) && provenShells(component, file).size > 0 });
    }
  }
  return mounts;
}
