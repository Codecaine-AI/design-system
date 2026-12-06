import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checkPlaceIds, placeAttrs, placeOf } from "../dist/js/place.js";

type Case = { set: "real-shape" | "crafted" | "fuzz"; kind: string; value: string; annotator: boolean };
type StoredCase = Omit<Case, "value"> & { codes: number[] };

/**
 * Synthetic ids in the shapes of stored record ids, crafted edge shapes and seeded fuzz, each with
 * the verdict of Annotator's own is_place_id (src/ax.rs and src/privacy.rs, built unchanged).
 * Values are stored as code points, so neither a fake key shape nor a random run trips a secret scanner.
 */
const cases: Case[] = (JSON.parse(readFileSync(join(import.meta.dir, "fixtures/place-ids.json"), "utf8")) as StoredCase[]).map(
  ({ codes, ...rest }) => ({ ...rest, value: String.fromCodePoint(...codes) }),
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
  type El = { _tag: "Element"; tag: string; attrs: Record<string, string>; children: Array<El | { _tag: "Text"; text: string }> };
  /** An Effect UI test element, such as play.root.container holds. */
  const el = (tag: string, attrs: Record<string, string> = {}, ...children: El["children"]): El => ({ _tag: "Element", tag, attrs, children });
  const text = (value: string) => ({ _tag: "Text" as const, text: value });

  test("passes good place ids, plain ids, bad kinds and one place id on two elements", () => {
    const root = el("#root", {},
      el("ul", {},
        el("li", { id: "session:ses_1" }, el("a", { href: "/s" }, text("One"))),
        el("li", { id: "session:ses_1" }, text("Again")),
        el("li", { id: "App-row-3" }, text("scoped")),
        el("li", { id: "a--b:c" }, text("bad kind, skipped")),
        el("p", { id: "doc:p1" })));
    expect(checkPlaceIds(root)).toEqual([]);
  });

  test("refuses a valid kind with a value Annotator refuses, at any depth, once per id", () => {
    const key = fake("sk-", "proj-", "abcdefghij0123456789abcdefghij0123");
    const root = el("#root", { id: "recipe:a?b=1" },
      el("div", {}, el("span", { id: "session:" }), el("i", { id: `recipe:${key}` })),
      el("b", { id: "session:a b" }), el("b", { id: "session:a b" }), text("<p id=\"session:\">"));
    expect(checkPlaceIds(root).map((p) => [p.reason, p.id])).toEqual([
      ["refused", "recipe:a?b=1"],
      ["refused", "session:"],
      ["refused", `recipe:${key}`],
      ["refused", "session:a b"],
    ]);
  });

  test("refuses for and aria references to a place id", () => {
    const root = el("#root", {},
      el("div", { "aria-labelledby": "label-1 session:ses_1" }),
      el("label", { for: "recipe:42" }, text("x")),
      el("span", { id: "label-1" }, text("ok")));
    expect(checkPlaceIds(root).map((p) => [p.reason, p.id])).toEqual([
      ["referenced", "session:ses_1"],
      ["referenced", "recipe:42"],
    ]);
  });

  test("reads each id reference as HTML does: one whole id, or a list split on ASCII white space", () => {
    const root = el("#root", {},
      el("input", { list: "recipe:choices" }),
      el("datalist", { id: "recipe:choices" }),
      el("label", { for: "session:one two" }),
      el("td", { headers: "h1 place:row-1" }),
      el("div", { "aria-labelledby": "part\u00a0session:one" }),
      el("button", { popovertarget: "menu-1", form: "f1" }),
      el("output", { for: "plain recipe:ingredient" }),
      el("output", { for: "plain\u000brecipe:no" }),
      el("div", { "aria-describedby": "plain\u000brecipe:vt" }));
    expect(checkPlaceIds(root).map((p) => [p.reason, p.id])).toEqual([
      ["referenced", "recipe:choices"],
      ["referenced", "session:one two"],
      ["referenced", "place:row-1"],
      ["referenced", "recipe:ingredient"],
      ["referenced", "recipe:vt"],
    ]);
  });

  test("reads a DOM node and everything under it", () => {
    type Node = { nodeType: number; attrs: Record<string, string>; kids: Node[] };
    const dn = (attrs: Record<string, string>, kids: Node[] = []): Node => ({ nodeType: 1, attrs, kids });
    const all = (n: Node): Node[] => n.kids.flatMap((k) => [k, ...all(k)]);
    const dom = (n: Node): ParentNode =>
      ({
        nodeType: n.nodeType,
        localName: n.attrs["data-tag"] ?? "div",
        getAttribute: (name: string) => n.attrs[name] ?? null,
        querySelectorAll: () => all(n).map((k) => dom(k)),
      }) as unknown as ParentNode;
    const tree = dn({ id: "recipe:a b" }, [
      dn({ id: "session:ok" }),
      dn({}, [dn({ "aria-controls": "tab:x" })]),
      dn({ "data-tag": "output", for: "plain recipe:out" }),
      dn({ "data-tag": "label", for: "plain recipe:lab" }),
    ]);
    expect(checkPlaceIds(dom(tree)).map((p) => [p.reason, p.id])).toEqual([
      ["refused", "recipe:a b"],
      ["referenced", "tab:x"],
      ["referenced", "recipe:out"],
    ]);
  });

  test("throws on an HTML string, which it would have to parse", () => {
    expect(() => checkPlaceIds('<p id="session:"></p>' as unknown as ParentNode)).toThrow(/not an HTML string/);
  });
});
