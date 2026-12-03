// Recognize the Effect UI builder forms used by app shells. Keep this separate
// from the legacy JSX check: an import alone says nothing about what renders.
import { lexJs } from "../../scan-literals";
import { importBindings, isPageFile, type ModuleGraph } from "./modules";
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
  private readonly functionBodies = new Set<number>();
  private readonly shadows: Array<{ names: Set<string>; range: Range }> = [];

  constructor(source: string) {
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
      this.recordFunction(parameters, this.skip(m.index + 2));
    }
    for (const [open, close] of this.pairs) {
      if (this.code[open] !== "(" || this.code[this.skip(close + 1)] !== "{") continue;
      const name = this.code.slice(0, open).trimEnd().match(new RegExp(`${ID}$`))?.[0];
      if (name && /^(if|for|while|switch|with)$/.test(name)) continue;
      this.recordFunction(this.code.slice(open + 1, close), this.skip(close + 1));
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

  private recordFunction(parameters: string, start: number): void {
    this.functionBodies.add(start);
    this.recordShadow(parameters, start);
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

  end(start: number): number {
    for (let i = start; i < this.code.length; i++) {
      const char = this.code[i]!;
      if (",;)}]".includes(char)) return i;
      if (char === "\n") {
        const before = this.code.slice(start, i).trimEnd().at(-1) ?? "";
        const after = this.code[this.skip(i + 1)] ?? "";
        if (!/[?:+&|.=]/.test(before) && !/[?:+&|.]/.test(after)) return i;
      }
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
  usesParameter(at: number): boolean;
  returnsAt(at: number): boolean;
}

interface ComponentView {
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

/** Read class arguments and child lists from chains rooted in the view parameter. */
function viewBuilders(syntax: Syntax, parameter: string, view: EffectView): Set<number> {
  const opens = new Set<number>();
  const builders = new RegExp(`(?<![\\w$.])${escape(parameter)}\\s*\\.\\s*(?:${TAGS})(?![\\w$])`, "g");
  for (const base of syntax.code.matchAll(builders)) {
    if (!view.usesParameter(base.index)) continue;
    let at = syntax.skip(base.index + base[0].length);
    if (syntax.code[at] === "(") {
      opens.add(at);
      at = (syntax.pairs.get(at) ?? at) + 1;
    }
    for (;;) {
      const chain = /^\s*\.\s*([\w$]+)\s*\(/.exec(syntax.code.slice(at));
      if (!chain || !BUILDER_METHODS.test(chain[1]!)) break;
      const open = at + chain[0].length - 1;
      const close = syntax.pairs.get(open);
      if (close === undefined) break;
      if (chain[1] === "class") view.classArguments.push([open + 1, close]);
      if (chain[1] === "children") opens.add(open);
      at = close + 1;
    }
  }
  return opens;
}

function inChildren(syntax: Syntax, at: number, start: number, allowed: Set<number>): boolean {
  for (let open = syntax.outer[at]!; open >= start; open = syntax.outer[open]!) {
    if (syntax.code[open] === "[") continue;
    if (syntax.code[open] === "{" || (!allowed.has(open) && /[\w$)\]]$/.test(syntax.code.slice(start, open).trimEnd()))) return false;
  }
  return true;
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
      // Returns from this view, excluding returns owned by nested functions.
      const returned = code[body] === "{"
        ? [...code.slice(body + 1, end).matchAll(/\breturn[ \t]+/g)].flatMap((ret): Range[] => {
          const at = body + 1 + ret.index;
          const start = at + ret[0].length;
          return syntax.returnsFrom(at, body) ? [[start, syntax.end(start)]] : [];
        })
        : [[body, end] satisfies Range];
      const view: EffectView = {
        classArguments: [],
        usesParameter: (at) => body <= at && at < end && syntax.unshadowed(parameter, at, body),
        returnsAt: (at) => returned.some(([start, stop]) => start <= at && at < stop),
      };
      const prefix = code.slice(0, expression);
      const declaration = prefix.match(/\b(export\s+)?const\s+([\w$]+)\s*=\s*$/);
      const callEnd = pairs.get(call);
      const declaresComponent = callEnd !== undefined && outer[expression] === -1
        && componentExpression(syntax, callEnd + 1, componentNames);
      const local = declaresComponent ? declaration?.[2] : undefined;
      const exported = new Set<string>();
      if (local && declaration?.[1]) exported.add(local);
      if (declaresComponent && /\bexport\s+default\s*$/.test(prefix)) exported.add("default");
      if (local) {
        for (const statement of code.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from\b)/g)) {
          for (const item of statement[1]!.split(",")) {
            const [original, alias] = item.trim().split(/\s+as\s+/);
            if (original === local) exported.add(alias ?? local);
          }
        }
        if (new RegExp(`\\bexport\\s+default\\s+${escape(local)}(?![\\w$.])`).test(code)) exported.add("default");
      }
      const children: string[] = [];
      const elementChildren = viewBuilders(syntax, parameter, view);
      const calls = new RegExp(`(?<![\\w$.])(${REF})\\s*\\(\\s*${escape(parameter)}\\s*(?=[,)])`, "g");
      for (const [start, stop] of returned) {
        for (const child of code.slice(start, stop).matchAll(calls)) {
          const ref = child[1]!.replace(/\s/g, "");
          const at = start + child.index;
          if (view.usesParameter(at) && syntax.unshadowed(ref.split(".")[0]!, at)
              && inChildren(syntax, at, start, elementChildren)) children.push(ref);
        }
      }
      components.push({ view, local, exports: exported, children });
    }
  }
  return components;
}

export function effectViews(source: string): EffectView[] {
  if (!source.includes(HTML)) return [];
  const bindings = importBindings(source);
  const html = valueNames(source, bindings, HTML, "Html");
  const component = valueNames(source, bindings, "@effect/ui", "Component");
  return html.length ? componentViews(new Syntax(source), html, component).map(({ view }) => view) : [];
}

const RUN = "run(?:Fork|Promise(?:Exit)?|Sync(?:Exit)?|Callback|Main)";
const PROVIDE = "provide(?:Merge)?";

function matchesMember(syntax: Syntax, ref: string, at: number, names: string[], methods: string): boolean {
  return names.some((name) => {
    const match = new RegExp(`^${escape(name)}\\.(?:${methods})$`).test(ref);
    return match && syntax.unshadowed(name.split(".")[0]!, at);
  });
}

/** Follow the mounted layer through the pipeline and local bindings that consume it. */
function usedMount(syntax: Syntax, start: number, end: number, effects: string[], layers: string[]): boolean {
  const { code, pairs, outer } = syntax;
  const seen = new Set<string>();
  const isRun = (ref: string, at: number) => matchesMember(syntax, ref, at, effects, RUN);
  const isLayer = (ref: string, at: number, methods: string) => matchesMember(syntax, ref, at, layers, methods);

  function used(start: number, end: number): boolean {
    const key = `${start}:${end}`;
    if (seen.has(key)) return false;
    seen.add(key);

    const pipe = /^\s*\.\s*pipe\s*\(/.exec(code.slice(end));
    if (pipe) {
      const open = end + pipe[0].length - 1;
      const close = pairs.get(open);
      if (close === undefined) return false;
      for (let at = syntax.skip(open + 1); at < close; at = syntax.skip(syntax.end(at) + 1)) {
        const stage = code.slice(at, syntax.end(at));
        const ref = stage.match(new RegExp(`^${REF}`))?.[0]?.replace(/\s/g, "");
        if (ref && isRun(ref, at) && stage.trim().replace(/\s/g, "") === ref) return true;
        if (!ref || !isLayer(ref, at, `launch|${PROVIDE}`)) return false;
      }
      return used(start, close + 1);
    }

    const prefix = code.slice(0, start);
    if (code.slice(end, syntax.end(end)).trim() !== "") return false;
    if (/(?<![\w$.])(?:return[ \t]+|yield\s*\*?\s*|=>\s*)$/.test(prefix)) return true;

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
    if (isRun(ref, callee.index!)) return true;
    if (isLayer(ref, callee.index!, "launch")) return used(callee.index!, close + 1);
    if (!isLayer(ref, callee.index!, PROVIDE)) return false;
    if ((outer[callee.index!] ?? -1) >= 0 && /\.\s*pipe\s*\(\s*$/.test(code.slice(0, callee.index))) {
      const pipeOpen = outer[callee.index!]!;
      const pipeClose = pairs.get(pipeOpen);
      // In a curried provide stage the enclosing pipeline carries the layer.
      // Only a run stage or a returned/yielded pipeline consumes that layer.
      if (pipeClose === undefined) return false;
      const stage = code.slice(close + 1, pipeClose).match(new RegExp(`^\\s*,\\s*(${REF})\\s*$`));
      if (stage && isRun(stage[1]!.replace(/\s/g, ""), close + 1)) return true;
      const receiver = code.slice(0, pipeOpen).match(new RegExp(`(?<![\\w$.])${REF}\\s*\\.\\s*pipe\\s*$`));
      return receiver?.index !== undefined && used(receiver.index, pipeClose + 1);
    }
    return used(callee.index!, close + 1);
  }

  return used(start, end);
}

interface EffectModule {
  readonly file: string;
  readonly bindings: ReturnType<typeof importBindings>;
  readonly components: ComponentView[];
  readonly mounts: string[];
}

function effectModule(file: string): EffectModule | undefined {
  const source = isPageFile(file) ? null : readText(file);
  if (!source) return undefined;
  const bindings = importBindings(source).filter((binding) => !binding.routed && (binding.reexports || source.startsWith("import", binding.index)));
  const html = valueNames(source, bindings, HTML, "Html");
  const hosts = valueNames(source, bindings, HTML, "BrowserHost");
  if (!html.length && !hosts.length && !bindings.some((binding) => binding.reexports)) return undefined;
  const syntax = new Syntax(source);
  const mounts: string[] = [];
  if (hosts.length) {
    const effects = valueNames(source, bindings, "effect", "Effect");
    const layers = valueNames(source, bindings, "effect", "Layer");
    for (const m of syntax.code.matchAll(/(?<![\w$.])[\w$]+/g)) {
      for (const host of hosts) {
        const call = member(syntax, m.index, host, "mount");
        if (!call) continue;
        const open = m.index + call[0].length - 1;
        const end = syntax.pairs.get(open);
        const component = syntax.code.slice(open + 1).match(new RegExp(`^\\s*(${REF})\\s*,`));
        if (end === undefined || !component) continue;
        const ref = component[1]!.replace(/\s/g, "");
        if (syntax.unshadowed(ref.split(".")[0]!, m.index) && usedMount(syntax, m.index, end + 1, effects, layers)) mounts.push(ref);
      }
    }
  }
  const component = valueNames(source, bindings, "@effect/ui", "Component");
  return { file, bindings, components: componentViews(syntax, html, component), mounts };
}

interface RenderedView {
  readonly view: EffectView;
  readonly composers: Set<string>;
}

/** Follow each live mount to the exact component export, then follow its view's child calls. */
export function renderedEffectViews(graph: ModuleGraph): Map<string, RenderedView[]> {
  const modules = new Map<string, EffectModule>();
  for (const file of graph.reachable) {
    const module = effectModule(file);
    if (module) modules.set(file, module);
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
    return file ? modules.get(file) : undefined;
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

  const rendered = new Map<string, RenderedView[]>();
  const seen = new Map<ComponentView, RenderedView>();
  function visit({ module, component }: ResolvedView, composer?: string): void {
    const known = seen.get(component);
    if (known) {
      if (composer) known.composers.add(composer);
      return;
    }
    const record = { view: component.view, composers: new Set(composer ? [composer] : []) };
    seen.set(component, record);
    const list = rendered.get(module.file) ?? [];
    list.push(record);
    rendered.set(module.file, list);
    for (const ref of component.children) {
      const child = resolveReference(module, ref);
      if (child) visit(child, module.file);
    }
  }
  for (const module of modules.values()) {
    for (const ref of module.mounts) {
      const component = resolveReference(module, ref);
      if (component) visit(component);
    }
  }
  return rendered;
}
