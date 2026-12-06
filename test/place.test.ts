import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPlaceIds, placeAttrs, placeOf } from "../dist/js/place.js";

type Case = { set: "real-shape" | "crafted" | "fuzz"; kind: string; value: string; annotator: boolean };
type StoredCase = Omit<Case, "value"> & { value64: string };

/**
 * Synthetic ids in the shapes of stored record ids, crafted edge shapes and seeded fuzz, each with
 * the verdict of Annotator's own is_place_id (src/ax.rs and src/privacy.rs, built unchanged).
 * Values are stored in base64, so the fake key shapes never trip a secret scanner.
 */
const cases: Case[] = (JSON.parse(readFileSync(join(import.meta.dir, "fixtures/place-ids.json"), "utf8")) as StoredCase[]).map(
  ({ value64, ...rest }) => ({ ...rest, value: Buffer.from(value64, "base64").toString("utf8") }),
);

/** A fake key of a listed shape, built from parts so the source holds no key shape. */
const fake = (...parts: string[]) => parts.join("");

const accepts = (kind: string, value: string) => placeAttrs(kind, value).id === `${kind}:${value}`;

describe("placeAttrs keeps Annotator's rule", () => {
  test("Annotator's own cases: the kind:value shape passes, library ids and bad kinds do not", () => {
    for (const [kind, value] of [["opt", "a"], ["tab", "a:b"], ["session", "ses_0042EXAMPLE"]] as const) {
      expect([kind, value, accepts(kind, value)]).toEqual([kind, value, true]);
    }
    for (const [kind, value] of [["", "r1:"], ["radix-", "r1:"], ["Block", "x"], ["1x", "y"], ["a--b", "c"], ["-a", "b"], ["a-", "c"], ["session", ""]] as const) {
      expect([kind, value, placeAttrs(kind, value)]).toEqual([kind, value, {}]);
    }
  });

  test("the privacy filter: no URL query, fragment or login, and no key shape", () => {
    for (const value of [
      "a?b=1",
      "page.html#top",
      "https://a.dev/x?y=1",
      "https://token@a.dev/x",
      "user:pw@host.dev",
      fake("sk-", "proj-", "abcdefghij0123456789abcdefghij0123"),
      fake("ghp", "_", "abcdefghijklmnopqrstuvwxyz0123456789"),
      fake("github", "_pat_", "abcdefghijklmnopqrstuvwxyz"),
      fake("xox", "b-", "1234567890abcdefghijkl"),
      fake("AI", "za", "SyA1234567890abcdefghijklmnopqrstuv"),
      fake("AK", "IA", "ABCDEFGHIJKLMNOP"),
      fake("ey", "JhbGciOiJIUzI1NiJ9", ".", "eyJzdWIiOiIxIn0.abc"),
      fake("-----", "BEGIN KEY-----x-----END KEY-----"),
    ]) {
      expect([value, placeAttrs("recipe", value)]).toEqual([value, {}]);
    }
    // Prose marks and a plain URL path stay: Annotator keeps them unchanged.
    for (const value of ["why?", "C#", "https://a.dev/x", "a…"]) expect([value, accepts("recipe", value)]).toEqual([value, true]);
  });

  test("the HTML rules: no white space of any kind, and at most 200 Unicode characters", () => {
    for (const value of ["a b", "a\tb", "a\nb", "a b", "a\u0085b", "a b", " a", "a "]) {
      expect([value, placeAttrs("recipe", value)]).toEqual([value, {}]);
    }
    expect(accepts("recipe", "x".repeat(193))).toBe(true);
    expect(placeAttrs("recipe", "x".repeat(194))).toEqual({});
    // Characters, not UTF-16 units: 193 emoji make a 200-character id.
    expect(accepts("recipe", "😀".repeat(193))).toBe(true);
    expect(placeAttrs("recipe", "😀".repeat(194))).toEqual({});
  });

  test("a code point this engine does not know counts as a letter, so a dotted name keeps its refusal", () => {
    // Rust's Unicode tables can know a letter this engine does not: then "<letter>.a#x" reads as an address there.
    expect(placeAttrs("session", "\u0378.a#section")).toEqual({});
    expect(accepts("session", "x.a#section")).toBe(false);
    expect(accepts("session", "\u2026.a#section")).toBe(true);
  });

  test("the kinds doc and block are the docs viewer's", () => {
    expect(placeAttrs("doc", "p1")).toEqual({});
    expect(placeAttrs("block", "intro")).toEqual({});
    expect(placeOf({ kind: "doc", id: "p1" })).toEqual({});
  });

  test("role group only when asked, and placeOf reads kind and id", () => {
    expect(placeAttrs("session", "ses_1")).toEqual({ id: "session:ses_1" });
    expect(placeAttrs("session", "ses_1", "group")).toEqual({ id: "session:ses_1", role: "group" });
    expect(placeOf({ kind: "project", id: "prj_1" })).toEqual({ id: "project:prj_1" });
    expect(placeOf({ kind: "project", id: "prj_1" }, "group")).toEqual({ id: "project:prj_1", role: "group" });
    expect(placeOf({ kind: "project", id: "prj 1" }, "group")).toEqual({});
  });

  test(`the corpus: the helper accepts no id Annotator refuses (${cases.length} cases)`, () => {
    expect(cases.filter((c) => accepts(c.kind, c.value) && !c.annotator)).toEqual([]);
  });

  test("the corpus: the helper refuses only for white space or a reserved kind", () => {
    const refused = cases.filter((c) => c.annotator && !accepts(c.kind, c.value));
    expect(refused.filter((c) => !/[\s\u0085]/u.test(c.value) && c.kind !== "doc" && c.kind !== "block")).toEqual([]);
    expect(cases.filter((c) => c.set === "real-shape" && !accepts(c.kind, c.value))).toEqual([]);
  });
});

describe("checkPlaceIds", () => {
  test("passes good place ids, plain ids and one place id on two elements", () => {
    const html =
      '<ul><li id="session:ses_1"><a href="/s">One</a></li><li id="session:ses_1">Again</li>' +
      '<li id="App-row-3">scoped</li><li id="a--b:c">bad kind, skipped</li><p id="doc:p1"></p></ul>';
    expect(checkPlaceIds(html)).toEqual([]);
  });

  test("refuses a valid kind with a value Annotator refuses, once per id", () => {
    const html =
      `<div id="recipe:a?b=1"><span id="session:"></span><i id='recipe:${fake("sk-", "proj-", "abcdefghij0123456789abcdefghij0123")}'></i>` +
      '<b id="session:a&#x20;b"></b><b id="session:a&#x20;b"></b></div>';
    expect(checkPlaceIds(html).map((p) => [p.reason, p.id])).toEqual([
      ["refused", "recipe:a?b=1"],
      ["refused", "session:"],
      ["refused", `recipe:${fake("sk-", "proj-", "abcdefghij0123456789abcdefghij0123")}`],
      ["refused", "session:a b"],
    ]);
  });

  test("refuses for and aria references to a place id, and reads quoted > and comments", () => {
    const html =
      '<!-- <i id="recipe:a?b=1"> --><div title="a > b" aria-labelledby="label-1 session:ses_1"></div>' +
      '<label for="recipe:42">x</label><span id="label-1">ok</span>';
    expect(checkPlaceIds(html).map((p) => [p.reason, p.id])).toEqual([
      ["referenced", "session:ses_1"],
      ["referenced", "recipe:42"],
    ]);
  });

  test("reads only live elements: raw-text content is text, and a comment hides nothing after it", () => {
    const html =
      '<iframe srcdoc="x"><div id="session:"></div></iframe><textarea><b id="recipe:a?b=1"></b></textarea>' +
      '<script>if (a <!--b) x("<i id=\'session:\'>")</script><p id="recipe:a b"></p><!-- <i id="session:"> -->' +
      '<SCRIPT>"</scriptx>"</SCRIPT ><span id="session:ok"></span><title><a id="session:"></a></title>';
    expect(checkPlaceIds(html).map((p) => [p.reason, p.id])).toEqual([["refused", "recipe:a b"]]);
  });

  test("reads svg and math as foreign content: self-closing tags, CDATA, no raw text, HTML again in foreignObject", () => {
    const cases: Array<[string, string[]]> = [
      ['<svg><title/></svg><p id="session:"></p>', ["session:"]],
      ['<svg><![CDATA[><script>]]></svg><p id="session:"></p>', ["session:"]],
      ['<svg><style><g id="session:"></g></style></svg>', ["session:"]],
      ['<svg><foreignObject><textarea><b id="session:"></b></textarea><i id="recipe:a b"></i></foreignObject></svg>', ["recipe:a b"]],
      ['<math><mi><script><b id="session:"></b></script></mi></math><p id="recipe:a b"></p>', ["recipe:a b"]],
      ['<svg><g><div></div><textarea><b id="session:"></b></textarea></g></svg><p id="recipe:a b"></p>', ["recipe:a b"]],
      ['<svg><title><b id="recipe:a b"></b></title></svg>', ["recipe:a b"]],
    ];
    for (const [html, refused] of cases) expect([html, checkPlaceIds(html).map((p) => p.id)]).toEqual([html, refused]);
  });

  test("reads a DOM node and everything under it", () => {
    type Node = { nodeType: number; attrs: Record<string, string>; kids: Node[] };
    const el = (attrs: Record<string, string>, kids: Node[] = []): Node => ({ nodeType: 1, attrs, kids });
    const all = (n: Node): Node[] => n.kids.flatMap((k) => [k, ...all(k)]);
    const dom = (n: Node): ParentNode =>
      ({
        nodeType: n.nodeType,
        getAttribute: (name: string) => n.attrs[name] ?? null,
        querySelectorAll: () => all(n).map((k) => dom(k)),
      }) as unknown as ParentNode;
    const tree = el({ id: "recipe:a b" }, [el({ id: "session:ok" }), el({}, [el({ "aria-controls": "tab:x" })])]);
    expect(checkPlaceIds(dom(tree)).map((p) => [p.reason, p.id])).toEqual([
      ["refused", "recipe:a b"],
      ["referenced", "tab:x"],
    ]);
  });
});
