/**
 * Applies the approved rows of a mapping table. A row changes the source only when its `approve`
 * is "yes", it has a replacement, its file sits inside the root, the whole file is byte-for-byte
 * the file propose read (by hash), and the literal stands at the recorded line and column as a
 * whole token. Everything else is reported, never guessed: any change to a file since propose makes
 * every row of that file stale (an identical line elsewhere is never taken for the row's line). A
 * file that is not valid UTF-8, or cannot be read or written, is skipped; the other files still change.
 */

import { accessSync, chmodSync, closeSync, constants, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { targetIn } from "./paths.ts";
import { joinedText } from "./slot.ts";
import { kindOf, prepareSource } from "./source.ts";
import { fileSha, isUtf8File, lineSha, NOT_UTF8, type Row, type Table } from "./table.ts";

// ApplyResult stays a TypeScript type: it uses the imported type Row.
export interface ApplyResult {
  applied: Row[];
  /** Approved rows that were not applied, with the reason. */
  skipped: Array<{ row: Row; reason: string }>;
  /** Rows without approve "yes". */
  unapproved: number;
  /** Files that changed (or would change with dryRun). */
  files: string[];
  /** Files whose text changed since propose (or that the table has no hash for): all their approved rows were skipped. */
  staleFiles: Array<{ file: string; rows: number; reason: string }>;
}

export const isApproved = (r: Row) => String(r.approve ?? "").trim().toLowerCase() === "yes";

/**
 * `rootReal` must already be vetted (see `applyRoot` in paths.ts): every row's file is resolved
 * inside it, symlinks included, and a row pointing elsewhere is skipped.
 */
export function applyTable(table: Table, rootReal: string, opts: { dryRun?: boolean } = {}): ApplyResult {
  const result: ApplyResult = { applied: [], skipped: [], unapproved: 0, files: [], staleFiles: [] };
  const byFile = new Map<string, Row[]>();
  for (const row of table.rows) {
    if (!isApproved(row)) {
      result.unapproved++;
      continue;
    }
    if (row.replacement === null || row.replacement === undefined || !row.literal) {
      result.skipped.push({ row, reason: "no replacement: edit by hand, or fill in `replacement`" });
      continue;
    }
    const list = byFile.get(row.file) ?? [];
    list.push(row);
    byFile.set(row.file, list);
  }

  for (const [file, rows] of byFile) {
    const target = targetIn(rootReal, file);
    if ("refused" in target) {
      for (const row of rows) result.skipped.push({ row, reason: `refused: ${target.refused}` });
      continue;
    }
    const skipFile = (list: Row[], reason: string) => {
      for (const row of list) result.skipped.push({ row, reason });
    };
    let text: string;
    try {
      if (!isUtf8File(target.path)) {
        skipFile(rows, `refused: ${NOT_UTF8}`);
        continue;
      }
      text = readFileSync(target.path, "utf8");
    } catch (err) {
      skipFile(rows, `the file could not be read: ${(err as Error).message}`);
      continue;
    }
    const want = table.files?.[file];
    const stale = !want
      ? "the table has no hash for this file (a table from an older codemod): run propose again"
      : fileSha(text) !== want
        ? "the file changed since propose (whole-file hash): run propose again"
        : null;
    if (stale) {
      for (const row of rows) result.skipped.push({ row, reason: `stale: ${stale}` });
      result.staleFiles.push({ file, rows: rows.length, reason: stale });
      continue;
    }
    const lines = text.split("\n");
    const edits = new Map<number, Array<{ row: Row; pos: number }>>();
    for (const row of rows) {
      const pos = findLiteral(lines, row);
      if (typeof pos === "string") {
        result.skipped.push({ row, reason: pos });
        continue;
      }
      const list = edits.get(row.line) ?? [];
      list.push({ row, pos });
      edits.set(row.line, list);
    }
    let changed = false;
    const applied: Row[] = [];
    for (const [line, list] of edits) {
      list.sort((a, b) => a.pos - b.pos);
      const kept: typeof list = [];
      for (const e of list) {
        const prev = kept[kept.length - 1];
        if (prev && e.pos < prev.pos + prev.row.literal.length) {
          result.skipped.push({ row: e.row, reason: `overlaps row ${prev.row.id} on the same characters` });
        } else kept.push(e);
      }
      let text = lines[line - 1];
      for (const e of [...kept].reverse()) {
        text = text!.slice(0, e.pos) + e.row.replacement + text!.slice(e.pos + e.row.literal.length);
        applied.push(e.row);
      }
      if (text !== lines[line - 1]) {
        lines[line - 1] = text!;
        changed = true;
      }
    }
    if (changed) {
      try {
        accessSync(target.path, constants.W_OK);
        accessSync(dirname(target.path), constants.W_OK);
        if (!opts.dryRun) replaceFile(target.path, lines.join("\n"));
      } catch (err) {
        skipFile(applied, `the file could not be written: ${(err as Error).message}`);
        continue;
      }
      result.files.push(file);
    }
    result.applied.push(...applied);
  }
  result.applied.sort((a, b) => a.id - b.id);
  result.skipped.sort((a, b) => a.row.id - b.row.id);
  return result;
}

const COLOR_CATEGORIES = new Set(["hex", "rgb", "hsl", "oklch", "otherColorFn", "namedColor"]);
const CLASS_CATEGORIES = new Set(["twArbitrary", "twArbitraryVar", "twPalette"]);

/**
 * Writes a sibling temp file and renames it over `path` (a real path, never a link), so a failed
 * write leaves the file as it was.
 */
function replaceFile(path: string, text: string): void {
  const mode = statSync(path).mode & 0o7777;
  const temp = join(dirname(path), `.${basename(path)}.codemod-${process.pid}.tmp`);
  const fd = openSync(temp, "wx", mode);
  try {
    try {
      writeFileSync(fd, text);
    } finally {
      closeSync(fd);
    }
    // The umask can take bits off the mode a new file is opened with.
    chmodSync(temp, mode);
    renameSync(temp, path);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

const FONT_SIZE_CLASS = /^!?text-\[(?:(?:length|size|number):)?\d*\.?\d+[a-z%]*\]$/;
const LINE_HEIGHT_MOD = /^\/(?:\d+(?:\.\d+)?|[a-z][\w-]*|\[[^\]\s]+\]|\(--[\w-]+\))!?(?:[\s"'`]|$)/;

/**
 * The literal's offset on its line, or why the row is stale. The line must hash to what propose
 * read, the literal must stand at the recorded column, and the characters around it must end the
 * token: `#fff` is not the start of `#fff000`, `13` is not the start of `135`.
 */
function findLiteral(lines: string[], row: Row): number | string {
  if (!row.lineSha) return "stale: the row has no line hash (a table from an older codemod): run propose again";
  if (!row.column) return "stale: the row has no column";
  const text = lines[row.line - 1];
  if (text === undefined) return `stale: line ${row.line} no longer exists`;
  if (lineSha(text) !== row.lineSha) return `stale: line ${row.line} changed since propose`;
  const pos = row.column - 1;
  if (text.slice(pos, pos + row.literal.length) !== row.literal) return `stale: line ${row.line} has no ${JSON.stringify(row.literal)} at column ${row.column}`;
  const before = text[pos - 1] ?? "";
  let after = text[pos + row.literal.length] ?? "";
  // `text-[13px]/5`: propose leaves the line height outside the literal, so it stays as written.
  if (after === "/" && FONT_SIZE_CLASS.test(row.literal) && LINE_HEIGHT_MOD.test(text.slice(pos + row.literal.length))) {
    const start = lines.slice(0, row.line - 1).reduce((n, l) => n + l.length + 1, pos);
    const kind = kindOf(row.file);
    if (kind && !joinedText(prepareSource(row.file, lines.join("\n"), kind), { start, end: start + row.literal.length, slot: "class" }, false)) after = "";
  }
  if (!boundaryOk(row, before, after)) return `stale: ${JSON.stringify(row.literal)} at column ${row.column} is part of a longer token`;
  return pos;
}

function boundaryOk(row: Row, before: string, after: string): boolean {
  const lit = row.literal;
  // A quoted string or a {…} attribute carries its own delimiters.
  if (/^["'`{]/.test(lit)) return true;
  if (CLASS_CATEGORIES.has(row.category)) return !/[\w\-/[\].$#@]/.test(before) && !/[\w\-/[]/.test(after);
  if (COLOR_CATEGORIES.has(row.category)) return !/[\w$#-]/.test(before) && !/[\w-]/.test(after);
  // Sizes, radii, spacing, families: no digit, dot or name character runs on.
  return !/[\w.$#-]/.test(before) && !/[\w.%-]/.test(after);
}
