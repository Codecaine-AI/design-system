/**
 * css/fonts.css: the package ships the Inter and IBM Plex Mono faces itself, and they are the exact
 * faces @codecaine-ai/text-measure measures with, so text laid out in a browser matches canvas measurement.
 * A small "-latin" subset of each face loads first and keeps the same metrics.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { PKG, parseCss, readJson, workspaceRoot } from "./support.ts";
import { Schema } from "effect"

const Face = Schema.Struct({
  family: Schema.mutableKey(Schema.String),
  weight: Schema.mutableKey(Schema.String),
  style: Schema.mutableKey(Schema.String),
  display: Schema.mutableKey(Schema.String),
  /** The unicode-range descriptor. */
  range: Schema.mutableKey(Schema.optional(Schema.String)),
  /** Absolute path of the woff2 file the src url() points at. */
  file: Schema.mutableKey(Schema.String)
})
type Face = typeof Face.Type

function faces(cssPath: string): Face[] {
  return parseCss(readFileSync(cssPath, "utf8"))
    .filter((b) => b.prelude === "@font-face")
    .map(({ declarations }) => {
      const d = Object.fromEntries(declarations);
      const url = /^url\("([^"]+)"\) format\("woff2"\)$/.exec(d.src ?? "");
      if (!url) throw new Error(`${cssPath}: unexpected src ${d.src}`);
      return { family: d["font-family"], weight: d["font-weight"], style: d["font-style"], display: d["font-display"], range: d["unicode-range"], file: resolve(dirname(cssPath), url[1]) };
    });
}

const all = faces(join(PKG, "css/fonts.css"));
/** The small subset faces (scripts/font-subsets.py), and the full faces they stand in front of. */
const isLatin = (f: Face) => f.file.endsWith("-latin.woff2");
const latin = all.filter(isLatin);
const own = all.filter((f) => !isLatin(f));
const root = workspaceRoot();
const textMeasure = root ? join(root, "codecaine/core/canvas/packages/text-measure") : null;

describe("css/fonts.css", () => {
  test("declares Inter 400-700 and IBM Plex Mono 400-600, each from a woff2 file inside the package", () => {
    expect(own.map((f) => `${f.family} ${f.weight}`)).toEqual([
      '"Inter" 400', '"Inter" 500', '"Inter" 600', '"Inter" 700',
      '"IBM Plex Mono" 400', '"IBM Plex Mono" 500', '"IBM Plex Mono" 600',
    ]);
    // Inside the package, so `npm pack` carries them and a strict CSP app serves them from its own origin.
    expect(all.filter((f) => !f.file.startsWith(join(PKG, "fonts/")) || !existsSync(f.file)).map((f) => f.file)).toEqual([]);
  });

  test("each face has a -latin subset under half its size, declared right after it so it wins for its characters", () => {
    expect(all.map(isLatin)).toEqual(own.flatMap(() => [false, true]));
    const descriptors = ({ file: _file, range: _range, ...rest }: Face) => rest;
    expect(latin.map(descriptors)).toEqual(own.map(descriptors));
    expect(latin.map((f) => f.file)).toEqual(own.map((f) => f.file.replace(".woff2", "-latin.woff2")));
    expect(latin.filter((f, i) => statSync(f.file).size * 2 > statSync(own[i]!.file).size).map((f) => f.file)).toEqual([]);
    expect(all.filter((f) => !f.range).map((f) => f.file)).toEqual([]);
  });

  test("the families are the ones the font tokens name first", () => {
    const base = readJson("dist/json/base.json");
    const unquote = (name: string) => name.trim().replace(/^(["'])(.*)\1$/, "$2");
    const first = (stack: string) => unquote(stack.split(",")[0]);
    expect([...new Set(own.map((f) => unquote(f.family)))]).toEqual([first(base["font.family.sans"]), first(base["font.family.mono"])]);
  });

  test.skipIf(!textMeasure || !existsSync(join(textMeasure, "fonts.css")))(
    "matches @codecaine-ai/text-measure: the same full faces, and byte-identical font files (skips without the workspace checkout)",
    () => {
      const theirs = faces(join(textMeasure!, "fonts.css"));
      const shape = (list: Face[]) => list.map(({ file, range: _range, ...rest }) => ({ ...rest, file: file.split("/").pop() }));
      expect(shape(own)).toEqual(shape(theirs));
      const differ = own.filter((f, i) => !readFileSync(f.file).equals(readFileSync(theirs[i].file))).map((f) => f.file);
      expect(differ).toEqual([]);
    },
  );
});
