/**
 * The mapping table: one row per literal, written as JSON (what `apply` reads) and Markdown (what a
 * reviewer reads). A reviewer sets `approve` to "yes" in the JSON, and may edit `replacement`.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Theme } from "./tokens.ts";
import { Effect, Data } from "effect";

/** A failure of table.ts: the message names what went wrong. */
class TableError extends Data.TaggedError("TableError")<{ readonly message: string }> {}

// Row stays a TypeScript type: it uses the imported type Theme.
export interface Row {
  id: number;
  /** Root-relative path of the source file. */
  file: string;
  line: number;
  /** 1-based column of the literal; null when the literal was not found as written. */
  column: number | null;
  /** sha256 (first 16 hex digits) of the whole source line at propose time; `apply` also checks the whole file (Table.files). */
  lineSha: string | null;
  /** scan-literals category (hex, rgb, twArbitrary, pxFontSize ...). */
  category: string;
  /** Color literals: definition (--x: #fff), fallback (var(--x, #fff)) or inline. */
  kind: "definition" | "fallback" | "inline" | null;
  /** The exact source text `apply` replaces. */
  literal: string;
  context: { property: string | null; selector: string | null; component: string | null; theme: Theme };
  /** Token path(s), or null when nothing maps. */
  proposed: string | null;
  /** Text that replaces `literal`, or null when the row needs a hand edit. */
  replacement: string | null;
  method: "role" | "nearest" | null;
  /** Color rows: ΔE (OKLab × 100) between the literal and the proposed token, both over the page surface. */
  deltaE: number | null;
  why: string;
  /** Set to "yes" to apply the row. */
  approve: string;
}

// Table stays a TypeScript type: it uses Row, which stays a TypeScript type.
export interface Table {
  tool: "codemod-literals";
  version: 1;
  app: string;
  root: string;
  createdAt: string;
  designSystem: { root: string; commit: string | null };
  scan: { paths: string[]; exclude: string[]; ext?: string; categories: string[] };
  /**
   * The Tailwind the class replacements target: the registry's stack.tailwind, or for a library
   * whose host compiles its classes (stack.utilityClasses) the host's stack.hostTailwind. "uno": no
   * class rewrites.
   */
  tailwind?: "v4" | "v3" | "none" | "uno";
  /**
   * sha256 of each file with rows, as propose read it. `apply` edits a file only while its whole
   * text still hashes the same: any change since propose makes every row of the file stale.
   */
  files?: Record<string, string>;
  /** Hits left out because their category is not in `scan.categories` (`--all` includes them), per category. */
  dropped?: Record<string, number>;
  /** role + nearest + unmapped = rows; handEdit counts mapped rows without a replacement (canvas, data objects, triplets, values not known to reach CSS, Markdown). */
  summary: { rows: number; role: number; nearest: number; unmapped: number; handEdit: number };
  rows: Row[];
}

/** Why a file cannot be rewritten: its text is decoded as UTF-8, so writing it back would replace every other byte. */
export const NOT_UTF8 = "the file is not valid UTF-8, so a rewrite would damage its other bytes: edit by hand";

export function isUtf8File(path: string): boolean {
  return isUtf8(readFileSync(path));
}

/** What a table stores to recognise a file: sha256 of its whole text. */
export function fileSha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** What a row stores to recognise its line: sha256 of the line text, first 16 hex digits. */
export function lineSha(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/** `12 pxSpacing, 3 twArbitraryVar`, largest first, or "" when nothing was dropped. */
export function droppedText(dropped: Record<string, number> | undefined): string {
  return Object.entries(dropped ?? {})
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([c, n]) => `${n} ${c}`)
    .join(", ");
}

export function summarize(rows: Row[]): Table["summary"] {
  return {
    rows: rows.length,
    role: rows.filter((r) => r.method === "role").length,
    nearest: rows.filter((r) => r.method === "nearest").length,
    unmapped: rows.filter((r) => r.method === null).length,
    handEdit: rows.filter((r) => r.method !== null && r.replacement === null).length,
  };
}

/** `<dir>/mapping-<n>` with n one past the highest existing table. */
export function nextTableBase(dir: string): string {
  let n = 0;
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      const m = f.match(/^mapping-(\d+)\.(?:json|md)$/);
      if (m) n = Math.max(n, Number(m[1]));
    }
  }
  return join(dir, `mapping-${n + 1}`);
}

const cell = (s: string | number | null) => (s === null || s === "" ? "" : String(s).replace(/\|/g, "\\|").replace(/\n/g, " "));
const code = (s: string | null) => (s ? `\`${s.replace(/`/g, "ˋ")}\`` : "");

export function toMarkdown(t: Table, jsonPath: string): string {
  const s = t.summary;
  const out: string[] = [];
  out.push(`# Literal mapping: ${t.app}`);
  out.push("");
  out.push(`- Root: \`${t.root}\`. Scan: ${t.scan.paths.map((p) => `\`${p}\``).join(", ")}${t.scan.exclude.length ? `, excluding ${t.scan.exclude.map((p) => `\`${p}\``).join(", ")}` : ""}.`);
  out.push(`- ${s.rows} rows: ${s.role} by role, ${s.nearest} by nearest color, ${s.unmapped} unmapped, ${s.handEdit} mapped but need a hand edit.`);
  const dropped = droppedText(t.dropped);
  if (dropped) out.push(`- Not in this table (soft categories; \`propose --all\` adds them): ${dropped}.`);
  if (t.tailwind) out.push(`- Classes target ${t.tailwind === "uno" ? "UnoCSS: no class rewrites" : t.tailwind === "none" ? "Tailwind v4 (the app has no Tailwind build)" : `Tailwind ${t.tailwind}`}.`);
  out.push(`- To apply: set \`"approve": "yes"\` on rows in \`${jsonPath}\` (edit \`replacement\` to change a proposal), then run \`bun run codemod:literals --app ${t.app} --root ${t.root} apply --table ${jsonPath}\`. A file edited since this table was written keeps all its rows: propose again.`);
  out.push("- ΔE is OKLab × 100 between the literal and the token, both drawn over the page surface; about 2 is the smallest visible step.");
  out.push("");
  out.push("| # | file:line | literal | context | proposed | replacement | how | ΔE | why | approve |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of t.rows) {
    const ctx = [r.context.property, r.context.selector, r.context.component ? `<${r.context.component}>` : null, r.context.theme === "dark" ? "dark" : null]
      .filter(Boolean)
      .join(" · ");
    out.push(
      `| ${r.id} | ${cell(`${r.file}:${r.line}`)} | ${cell(code(r.literal))} | ${cell(ctx)} | ${cell(r.proposed ?? "none")} | ${cell(code(r.replacement))} | ${cell(r.method)} | ${cell(r.deltaE)} | ${cell(r.why)} | ${cell(r.approve)} |`,
    );
  }
  out.push("");
  return out.join("\n");
}

export function writeTable(dir: string, t: Table): { json: string; md: string } {
  mkdirSync(dir, { recursive: true });
  const base = nextTableBase(dir);
  const json = `${base}.json`;
  const md = `${base}.md`;
  writeFileSync(json, JSON.stringify(t, null, 2) + "\n");
  writeFileSync(md, toMarkdown(t, json));
  return { json, md };
}

export function readTable(path: string): Table {
  return Effect.runSync(Effect.gen(function* () {
    const t = JSON.parse(readFileSync(path, "utf8")) as Table;
    if (t.tool !== "codemod-literals" || !Array.isArray(t.rows)) return yield* new TableError({ message: `${path}: not a codemod-literals table` });
    return t;
  }));
}
