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

const isTagNameStart = (c) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122);
const isHtmlSpace = (c) => c === 9 || c === 10 || c === 12 || c === 13 || c === 32;

/**
 * The attributes of every start tag in serialized HTML, such as `HtmlServer.renderToHtml` gives.
 * It reads a tag at each `<` and a letter, with the attribute rules of the HTML tokenizer, and skips
 * no context: comments, CDATA and raw text are read too. So it never misses a live element. Text
 * shaped like a tag inside a script, comment or CDATA can add a report, and never hides one.
 */
function attributesOfHtml(html) {
  const elements = [];
  const n = html.length;
  for (let lt = html.indexOf("<"); lt >= 0; lt = html.indexOf("<", lt + 1)) {
    if (!isTagNameStart(html.charCodeAt(lt + 1))) continue;
    let i = lt + 1;
    while (i < n && !isHtmlSpace(html.charCodeAt(i)) && html[i] !== "/" && html[i] !== ">") i++;
    const attrs = new Map();
    while (i < n && html[i] !== ">") {
      if (isHtmlSpace(html.charCodeAt(i)) || html[i] === "/") {
        i++;
        continue;
      }
      // An attribute name runs to white space, "/", ">" or "=", and its first character can be "=".
      const nameStart = i++;
      while (i < n && !isHtmlSpace(html.charCodeAt(i)) && html[i] !== "/" && html[i] !== ">" && html[i] !== "=") i++;
      const name = html.slice(nameStart, i).toLowerCase();
      while (i < n && isHtmlSpace(html.charCodeAt(i))) i++;
      let value = "";
      if (html[i] === "=") {
        i++;
        while (i < n && isHtmlSpace(html.charCodeAt(i))) i++;
        const quote = html[i];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, i + 1);
          const end = close < 0 ? n : close;
          value = html.slice(i + 1, end);
          i = end + 1;
        } else {
          const valueStart = i;
          while (i < n && !isHtmlSpace(html.charCodeAt(i)) && html[i] !== ">") i++;
          value = html.slice(valueStart, i);
        }
      }
      if (!attrs.has(name)) attrs.set(name, decodeEntities(value));
    }
    elements.push((attr) => attrs.get(attr) ?? null);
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
