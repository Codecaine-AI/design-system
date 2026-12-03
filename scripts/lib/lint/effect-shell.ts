// Recognize the Effect UI builder forms used by app shells. Keep this separate
// from the legacy JSX check: an import alone says nothing about what renders.
import { lexJs } from "../../scan-literals";
import { importBindings, isPageFile, MAX_BARRELS, type ModuleGraph } from "./modules";
import { readText } from "./workspace";
type Range = [start: number, end: number];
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

  unshadowed(name: string, at: number, boundAfter = -1): boolean {
    return !this.shadows.some(({ names, range: [start, end] }) =>
      start > boundAfter && start <= at && at < end && names.has(name));
  }
}

export interface EffectView {
  readonly classArguments: Range[];
}

interface ComponentView {
  readonly mountable: boolean;
  readonly view: EffectView;
  readonly local: string | undefined;
  readonly exports: Set<string>;
  readonly children: string[];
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

/** Only element chains rooted in the view's builder binding contribute classes. */
function viewClasses(syntax: Syntax, parameter: string, usesParameter: (at: number) => boolean, fluent: boolean): Range[] {
  const classes: Range[] = [];
  const builders = new RegExp(`(?<![\\w$.])${escape(parameter)}\\s*\\.\\s*(?:${TAGS})(?![\\w$])`, "g");
  for (const base of syntax.code.matchAll(builders)) {
    if (!usesParameter(base.index)) continue;
    let at = syntax.skip(base.index + base[0].length);
    if (syntax.code[at] === "(") {
      const close = syntax.pairs.get(at);
      if (close === undefined) continue;
      at = close + 1;
    }
    for (;;) {
      const chain = BUILDER_CALL.exec(syntax.code.slice(at));
      if (!chain || !BUILDER_METHODS.test(chain[1]!)) break;
      const open = at + chain[0].length - 1;
      const close = syntax.pairs.get(open);
      if (close === undefined) break;
      if (chain[1] === "class" && fluent) classes.push([open + 1, close]);
      else classes.push(...builderClassAttributes(syntax, chain[1]!, open, close));
      at = close + 1;
    }
  }
  return classes;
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

function renderBody(syntax: Syntax, parameter: string, body: number, end: number, fluent: boolean, typed = true) {
  const usesParameter = (at: number) => body <= at && at < end && syntax.unshadowed(parameter, at, body);
  const children: string[] = [];
  const calls = new RegExp(`(?<![\\w$.])(${REF})\\s*\\(\\s*${escape(parameter)}\\s*(?=[,)])`, "g");
  for (const child of syntax.code.slice(body, end).matchAll(calls)) {
    const ref = child[1]!.replace(/\s/g, "");
    const at = body + child.index;
    if (usesParameter(at) && syntax.unshadowed(ref.split(".")[0]!, at)) children.push(ref);
  }
  const view: EffectView = { classArguments: typed ? viewClasses(syntax, parameter, usesParameter, fluent) : [] };
  return { view, children };
}

function componentViews(syntax: Syntax, html: string[]): ComponentView[] {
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
      // The initializer starts with an Effect component. Static lint does
      // not decide whether later expressions change what the app mounts.
      const declaresComponent = outer[expression] === -1;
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
  return [...componentViews(syntax, html), ...viewHelpers(syntax, includeDelegates)];
}

export function effectViews(source: string): EffectView[] {
  if (!source.includes(HTML)) return [];
  return moduleViews(source, new Syntax(source), importBindings(source)).map(({ view }) => view);
}

interface EffectModule {
  readonly file: string;
  readonly bindings: ReturnType<typeof importBindings>;
  readonly components: ComponentView[];
}

function mountCalls(syntax: Syntax, hosts: string[]): string[] {
  const refs: string[] = [];
  for (const match of syntax.code.matchAll(/(?<![\w$.])[\w$]+/g)) {
    for (const host of hosts) {
      const call = member(syntax, match.index, host, "mount");
      if (!call) continue;
      const open = match.index + call[0].length - 1;
      const argument = syntax.code.slice(open + 1).match(new RegExp(`^\\s*(${REF})\\s*(?=[,)])`));
      if (!argument || !syntax.pairs.has(open)) continue;
      const ref = argument[1]!.replace(/\s/g, "");
      if (syntax.unshadowed(ref.split(".")[0]!, match.index)) refs.push(ref);
    }
  }
  return refs;
}

type MountViews = Map<string, Set<EffectView>>;

/** Follow static view references from each reachable BrowserHost.mount call. */
export function effectMounts(graph: ModuleGraph): MountViews[] {
  const modules = new Map<string, EffectModule>();
  const sources = new Map<string, { syntax: Syntax; bindings: ReturnType<typeof importBindings> }>();

  function moduleFor(file: string): EffectModule | undefined {
    const known = modules.get(file);
    if (known) return known;
    if (!graph.reachable.has(file) || isPageFile(file)) return undefined;
    const data = sources.get(file);
    const source = data?.syntax.source ?? readText(file);
    if (source === null) return undefined;
    const { syntax, bindings } = data ?? { syntax: new Syntax(source), bindings: importBindings(source) };
    const result = { file, bindings, components: moduleViews(source, syntax, bindings, true) };
    modules.set(file, result);
    return result;
  }

  type ResolvedView = { module: EffectModule; component: ComponentView };
  function resolveExport(module: EffectModule, name: string, barrels = MAX_BARRELS): ResolvedView | undefined {
    const component = module.components.find((candidate) => candidate.exports.has(name));
    if (component) return { module, component };
    if (!barrels) return undefined;
    for (const binding of module.bindings) {
      if (!binding.reexports) continue;
      const imported = binding.reexports === "*" ? name : binding.reexports.find((item) => item.exported === name)?.imported;
      const remote = imported && destination(module, binding.spec);
      if (!remote || !imported) continue;
      const result = resolveExport(remote, imported, barrels - 1);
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
      if (imported && remote) return resolveExport(remote, imported);
    }
    return undefined;
  }

  function visit({ module, component }: ResolvedView, mounted: MountViews): void {
    const views = mounted.get(module.file) ?? new Set();
    if (views.has(component.view)) return;
    views.add(component.view);
    mounted.set(module.file, views);
    for (const ref of component.children) {
      const child = resolveReference(module, ref);
      if (child) visit(child, mounted);
    }
  }

  const mounts: MountViews[] = [];
  for (const file of graph.reachable) {
    const source = isPageFile(file) ? null : readText(file);
    if (!source?.includes(HTML)) continue;
    const bindings = importBindings(source);
    const hosts = valueNames(source, bindings, HTML, "BrowserHost");
    if (!hosts.length) continue;
    const syntax = new Syntax(source);
    sources.set(file, { syntax, bindings });
    const module = moduleFor(file);
    if (!module) continue;
    for (const ref of mountCalls(syntax, hosts)) {
      const component = resolveReference(module, ref);
      if (!component?.component.mountable) continue;
      const views: MountViews = new Map();
      visit(component, views);
      mounts.push(views);
    }
  }
  return mounts;
}
