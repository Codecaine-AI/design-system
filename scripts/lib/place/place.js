/**
 * Place ids: a stable `kind:value` HTML id that names one stored record, such as
 * `session:ses_0042…`. A screen-capture tool (Annotator) reads it through the
 * platform accessibility tree (Chromium exposes `id` as AXDOMIdentifier, never
 * `data-*`), from the clicked element and each parent, and keeps the nearest one.
 *
 * The rules below are Annotator's `is_place_id` and its privacy filter
 * (`src/ax.rs`, `src/privacy.rs`), ported as they are, plus the HTML id rule
 * (no white space) and two reserved kinds. An id Annotator refuses with a valid
 * kind stops its whole climb, so it hides the place of every parent: the helpers
 * give `{}` for any id that is not safe, never a bad id.
 */

/** Annotator's `MAX_CHARS`: the most Unicode characters a whole id may have. */
const MAX_CHARS = 200;

/** Kinds the docs viewer owns: `doc:<id>` and `block:<id>`. */
const RESERVED_KINDS = new Set(["doc", "block"]);

/** The kind rule of Annotator's `place_kind`: lowercase words of ASCII letters and digits joined by single hyphens. */
const KIND = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** Rust `char::is_whitespace` (Unicode White_Space) and JS `\s`, together. */
const WHITE_SPACE = /[\s\u0085]/u;

/**
 * Rust `char::is_alphanumeric`: Alphabetic or Numeric. A code point this JS engine does not know
 * (`Cn`) counts too: Rust's Unicode tables can be newer, and reading it as alphanumeric only refuses more.
 */
const ALPHANUMERIC = /^[\p{Alphabetic}\p{N}\p{Cn}]$/u;

const isAsciiAlnum = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isAsciiDigit = (c) => c >= 48 && c <= 57;
const isAsciiUpper = (c) => c >= 65 && c <= 90;
const isBase64Url = (c) => isAsciiAlnum(c) || c === 95 /* _ */ || c === 45; /* - */

// ---------------------------------------------------------------------------
// Annotator's rule
// ---------------------------------------------------------------------------

/** The kind before the first `:`, when it has Annotator's kind shape. */
function placeKind(id) {
  const colon = id.indexOf(":");
  if (colon < 0) return undefined;
  const kind = id.slice(0, colon);
  return KIND.test(kind) ? kind : undefined;
}

/**
 * Annotator's `is_place_id`: a kind, a value that is not empty, at most 200
 * characters, and text the privacy filter gives back unchanged.
 */
function isPlaceId(id) {
  if (placeKind(id) === undefined) return false;
  if (id.slice(id.indexOf(":") + 1) === "") return false;
  if ([...id].length > MAX_CHARS) return false;
  return privacyKeeps(id);
}

/**
 * Whether Annotator's `privacy::text` gives `raw` back unchanged: each white-space
 * word keeps its query, fragment and login (`bare_token`), the words join with
 * single spaces, and no key shape is masked (`mask_keys`).
 */
function privacyKeeps(raw) {
  const words = raw.split(/[\s\u0085]+/u).filter((word) => word !== "");
  if (words.length === 0 || words.join(" ") !== raw) return false;
  if (!words.every((word) => bareToken(word) === word)) return false;
  return !hasKey(raw);
}

// ---- bare_token: a word without the query, fragment and login of a URL ----

/** What may stand in front of a URL in a word: `(a.dev/x)`. */
const OPENERS = new Set(["(", "[", "{", "<", '"', "'", "“", "‘", "«"]);
/** What may end a word of prose after its `?` or `#`: `(why?)`. */
const CLOSERS = new Set([")", "]", "}", ">", '"', "'", "”", "’", "»", ".", ",", ";", ":", "!", "?", "…"]);
/** Schemes followed by `someone@host` and no slashes. */
const ADDRESS_SCHEMES = ["mailto", "sip", "sips", "xmpp", "acct", "im", "pres"];

function trimOpeners(word) {
  let at = 0;
  while (at < word.length) {
    const c = String.fromCodePoint(word.codePointAt(at));
    if (!OPENERS.has(c)) break;
    at += c.length;
  }
  return word.slice(at);
}

function bareToken(token) {
  const scheme = token.indexOf("://");
  let at = 0;
  for (const c of token) {
    if ((c === "?" || c === "#") && ((scheme >= 0 && scheme < at) || isQuery(token.slice(0, at), token.slice(at + 1)))) {
      return withoutLogin(token.slice(0, at));
    }
    at += c.length;
  }
  return withoutLogin(token);
}

function isQuery(before, after) {
  return [...after].some((c) => !CLOSERS.has(c)) && (after.includes("=") || urlLike(before));
}

function urlLike(word) {
  const chars = [...trimOpeners(word)];
  if (chars.includes("/")) return true;
  for (let i = 0; i + 2 < chars.length; i++) {
    const [a, b, c] = [chars[i], chars[i + 1], chars[i + 2]];
    if (ALPHANUMERIC.test(a) && ((b === "." && ALPHANUMERIC.test(c)) || (b === ":" && /^[0-9]$/.test(c)))) return true;
  }
  return false;
}

const asciiLower = (s) => s.replace(/[A-Z]/g, (c) => c.toLowerCase());

/** Where the host of the address in a word starts, and whether anything before an `@` there is a login. */
function hostStart(word) {
  const slashes = (from) => {
    let n = 0;
    while (from + n < word.length && (word[from + n] === "/" || word[from + n] === "\\")) n++;
    return n;
  };
  let colon = word.indexOf(":/");
  if (colon < 0) colon = word.indexOf(":\\");
  if (colon >= 0) {
    const run = slashes(colon + 1);
    const file = asciiLower(word.slice(0, colon)).endsWith("file");
    return [colon + 1 + (file ? Math.min(run, 2) : run), true];
  }
  const lead = word.length - trimOpeners(word).length;
  const run = slashes(lead);
  if (run >= 2) return [lead + run, true];
  const scheme = word.slice(lead).split(":")[0];
  if (scheme.length < word.length - lead && ADDRESS_SCHEMES.some((name) => asciiLower(scheme) === name)) {
    return [lead + scheme.length + 1, false];
  }
  return [lead, false];
}

function withoutLogin(word) {
  const [hostAt, any] = hostStart(word);
  const rest = word.slice(hostAt);
  const slash = rest.search(/[/\\]/);
  const host = slash < 0 ? rest : rest.slice(0, slash);
  const at = host.lastIndexOf("@");
  if (at >= 0 && (any || host.slice(0, at).includes(":"))) return word.slice(0, hostAt) + rest.slice(at + 1);
  return word;
}

// ---- mask_keys: whether any whole key of a listed shape is in the text ----

const SK_LABELS = ["ant-api03-", "ant-admin01-", "ant-oat01-", "proj-", "svcacct-", "admin-", "or-v1-"];

/** How many code units from `from` on pass `ok` (every `ok` takes ASCII only, as Rust's byte run does). */
function run(s, from, ok) {
  let n = 0;
  while (from + n < s.length && ok(s.charCodeAt(from + n))) n++;
  return n;
}

function hasKey(text) {
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at);
    const before = at > 0 ? text.charCodeAt(at - 1) : undefined;
    if (code < 128 && !(before !== undefined && isAsciiAlnum(before)) && keyAt(text.slice(at), before === 45)) return true;
  }
  return false;
}

/** Whether `s` starts with a key of a listed shape (Annotator's `key_at` is `Some`). */
function keyAt(s, afterHyphen) {
  const b = (i) => (i < s.length ? s.charCodeAt(i) : undefined);
  if (s.startsWith("AKIA") || s.startsWith("ASIA")) {
    const n = run(s, 4, (c) => isAsciiUpper(c) || isAsciiDigit(c));
    const next = b(20);
    return n >= 16 && !(next !== undefined && isAsciiAlnum(next));
  }
  if (["ghp_", "gho_", "ghu_", "ghs_", "ghr_"].some((p) => s.startsWith(p))) return run(s, 4, isAsciiAlnum) >= 36;
  if (s.startsWith("github_pat_")) return run(s, 11, (c) => isAsciiAlnum(c) || c === 95) >= 22;
  if (s.startsWith("xox") && "aberps".includes(s[3] ?? "\0") && s[4] === "-") {
    const n = run(s, 5, (c) => isAsciiAlnum(c) || c === 45);
    return n >= 20 && isAsciiDigit(s.charCodeAt(5));
  }
  if (s.startsWith("AIza")) return run(s, 4, isBase64Url) === 35;
  if (s.startsWith("sk-") && !afterHyphen) {
    const label = SK_LABELS.find((l) => s.slice(3).startsWith(l));
    if (label !== undefined) return run(s, 3 + label.length, isBase64Url) >= 20;
    const n = run(s, 3, (c) => isAsciiAlnum(c) || c === 45);
    const body = s.slice(3, 3 + n);
    return n >= 32 && !body.includes("-") && /[0-9]/.test(body);
  }
  if (s.startsWith("eyJ")) {
    const head = run(s, 3, isBase64Url);
    const body = run(s, 4 + head, isBase64Url);
    return !(head < 10 || b(3 + head) !== 46 /* . */ || body < 10);
  }
  return s.startsWith("-----BEGIN ");
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function placeAttrs(kind, value, role) {
  if (typeof kind !== "string" || typeof value !== "string") return {};
  if (!KIND.test(kind) || RESERVED_KINDS.has(kind)) return {};
  const id = `${kind}:${value}`;
  if (WHITE_SPACE.test(value) || !isPlaceId(id)) return {};
  return role === "group" ? { id, role } : { id };
}

export function placeOf(record, role) {
  if (record === null || typeof record !== "object") return {};
  return placeAttrs(record.kind, record.id, role);
}

/** Attributes whose value is a list of element ids that another element points at. */
const ID_REFERENCES = [
  "for",
  "aria-activedescendant",
  "aria-controls",
  "aria-describedby",
  "aria-details",
  "aria-errormessage",
  "aria-flowto",
  "aria-labelledby",
  "aria-owns",
];

/** The named character references an HTML serializer writes in an attribute value. */
const ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: "\u00a0" };

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (whole, ref) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

/**
 * Elements whose content is raw text, not markup, in HTML content: a `<` inside them starts no element.
 * noscript is left out: with scripting off its content is markup, and reading it can only report more.
 */
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "iframe", "noembed", "noframes", "xmp"]);
/** SVG and MathML elements whose content is HTML again (HTML integration and text integration points). */
const HTML_INSIDE_FOREIGN = new Set(["foreignobject", "desc", "title", "mi", "mo", "mn", "ms", "mtext"]);
/** HTML start tags that end foreign content, as the HTML parser does. */
const BREAKOUT = new Set([
  "b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4",
  "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small",
  "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var",
]);
const START_TAG = /<([a-zA-Z][^\s/>]*)((?:\s+[^\s"'=<>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>/y;
const END_TAG = /<\/([a-zA-Z][^\s/>]*)[^>]*>/y;
const ATTRIBUTE = /([^\s"'=<>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/**
 * The attributes of each live start tag in serialized HTML, such as `HtmlServer.renderToHtml` gives,
 * in document order. Comments, end tags, doctypes and the content of HTML raw-text elements are
 * skipped. Inside `svg` and `math` a tag can close itself, `<![CDATA[` runs to `]]>` and no element
 * is raw text, until an integration point such as `foreignObject` holds HTML again.
 */
function attributesOfHtml(html) {
  const elements = [];
  // The open elements that change how content reads: svg, math, the elements in them, and integration points.
  const open = [];
  const foreign = () => open.length > 0 && open[open.length - 1].foreign;
  let at = 0;
  while (at < html.length) {
    const lt = html.indexOf("<", at);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) {
      if (html.startsWith("<!-->", lt)) at = lt + 5;
      else if (html.startsWith("<!--->", lt)) at = lt + 6;
      else {
        const end = html.indexOf("-->", lt + 4);
        at = end < 0 ? html.length : end + 3;
      }
      continue;
    }
    if (foreign() && html.startsWith("<![CDATA[", lt)) {
      const end = html.indexOf("]]>", lt + 9);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    if (html[lt + 1] === "/") {
      END_TAG.lastIndex = lt;
      const tag = END_TAG.exec(html);
      if (tag === null) {
        at = lt + 1;
        continue;
      }
      const name = tag[1].toLowerCase();
      const index = open.map((entry) => entry.name).lastIndexOf(name);
      if (index >= 0) open.length = index;
      at = END_TAG.lastIndex;
      continue;
    }
    if (html[lt + 1] === "!" || html[lt + 1] === "?") {
      const end = html.indexOf(">", lt + 2);
      at = end < 0 ? html.length : end + 1;
      continue;
    }
    START_TAG.lastIndex = lt;
    const tag = START_TAG.exec(html);
    if (tag === null) {
      at = lt + 1;
      continue;
    }
    const name = tag[1].toLowerCase();
    const selfClosing = tag[3] === "/";
    const attrs = new Map();
    for (const [, attr, double, single, bare] of (tag[2] ?? "").matchAll(ATTRIBUTE)) {
      const key = attr.toLowerCase();
      if (!attrs.has(key)) attrs.set(key, decodeEntities(double ?? single ?? bare ?? ""));
    }
    elements.push((attr) => attrs.get(attr) ?? null);
    at = START_TAG.lastIndex;
    if (foreign() && (BREAKOUT.has(name) || (name === "font" && ["color", "face", "size"].some((a) => attrs.has(a))))) {
      while (foreign()) open.pop();
    }
    if (foreign()) {
      if (!selfClosing) open.push({ name, foreign: !HTML_INSIDE_FOREIGN.has(name) });
      continue;
    }
    if (name === "svg" || name === "math") {
      if (!selfClosing) open.push({ name, foreign: true });
      continue;
    }
    if (name === "plaintext") break;
    if (RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}[\\s/>]`, "ig");
      close.lastIndex = at;
      const found = close.exec(html);
      at = found === null ? html.length : found.index;
    }
  }
  return elements;
}

function attributesOfNode(root) {
  const nodes = [...(root.nodeType === 1 ? [root] : []), ...root.querySelectorAll("*")];
  return nodes.map((node) => (name) => node.getAttribute(name));
}

export function checkPlaceIds(root) {
  const problems = [];
  const seen = new Set();
  const add = (id, reason, message) => {
    const key = `${reason}\u0000${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    problems.push({ id, reason, message });
  };
  const elements = typeof root === "string" ? attributesOfHtml(root) : attributesOfNode(root);
  for (const attr of elements) {
    const id = attr("id");
    if (id !== null && placeKind(id) !== undefined && (WHITE_SPACE.test(id) || !isPlaceId(id))) {
      add(id, "refused", `Annotator refuses the place id "${id}" and stops its climb, so no parent place is read. Set it with placeOf or placeAttrs.`);
    }
    for (const name of ID_REFERENCES) {
      const value = attr(name);
      if (value === null) continue;
      for (const target of value.split(/\s+/)) {
        if (target !== "" && placeKind(target) !== undefined) {
          add(target, "referenced", `${name} points at "${target}", which has the place id shape. One record can show twice on a page, so give the target its own unique id.`);
        }
      }
    }
  }
  return problems;
}
