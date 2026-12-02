/**
 * Shared types of the conformance linter (`bun run lint:apps`).
 *
 * One module per check lives next to this file. Each check is a function from an
 * `AppContext` to a `CheckOutput`; `run.ts` decides which checks run for an app,
 * turns outputs into `CheckResult`s and builds the report the CLI prints.
 */

import { LINT_CHECK_IDS, type AppEntry, type CheckId } from "../registry";
import type { DesignSystemBuild } from "./design-system";
import type { LoadGraph } from "./loads";
import type { ModuleGraph } from "./modules";
import type { LiteralScan, SourceFile } from "./workspace";
import { Schema } from "effect"

export const PassNumber = Schema.Literals([1, 2, 3])
export type PassNumber = typeof PassNumber.Type
export const CheckStatus = Schema.Literals(["pass", "fail", "n/a", "warn"])
export type CheckStatus = typeof CheckStatus.Type

/** One violation or warning. `file` is workspace-relative (absolute when outside the root); `line` is 1-based, 0 when the finding is about a file or the app as a whole. */
export const Finding = Schema.Struct({
  file: Schema.mutableKey(Schema.String),
  line: Schema.mutableKey(Schema.Number),
  message: Schema.mutableKey(Schema.String)
})
export type Finding = typeof Finding.Type

// TODO(port:S-STRUCT) CheckResult stays a TypeScript type: it uses the imported type CheckId.
export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  /** Why the check is n/a. */
  reason?: string;
  violations: Finding[];
  warnings: Finding[];
}

// TODO(port:S-STRUCT) AppResult stays a TypeScript type: it uses CheckResult, which stays a TypeScript type.
export interface AppResult {
  id: string;
  ok: boolean;
  checks: CheckResult[];
  /** Hard literals in the scan dirs (allowlisted ones included) and the registry floor. `hard` is null when the scan could not run. */
  literals: { hard: number | null; floor: number };
}

// TODO(port:S-STRUCT) LintReport stays a TypeScript type: it uses AppResult, which stays a TypeScript type.
export interface LintReport {
  root: string;
  pass: PassNumber | null;
  designSystem: { commit: string; dirty: boolean; tokensCssSha256: string };
  apps: AppResult[];
}

/** What a check returns. `na` says the app data leaves nothing to check (a non-shell app has no shell); for a check the registry requires, that is a violation. */
export const CheckOutput = Schema.Struct({
  violations: Schema.mutableKey(Schema.mutable(Schema.Array(Finding))),
  warnings: Schema.mutableKey(Schema.mutable(Schema.Array(Finding))),
  na: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type CheckOutput = typeof CheckOutput.Type

/** Everything a check needs about one app. Expensive parts are computed once, on first use. */
export interface AppContext {
  app: AppEntry;
  /** Real path of --root. */
  root: string;
  /** Absolute app package root. */
  appRoot: string;
  /** Directory of apps.json: allowlist paths resolve against it. */
  registryDir: string;
  ds: DesignSystemBuild;
  /** Workspace-relative posix path, or the absolute path when outside the root. */
  rel(abs: string): string;
  /** Source files of the scan spec (scan-literals' file selection, tests and generated files skipped). */
  sources(): SourceFile[];
  /** Stylesheet loads reached from the entry stylesheet. */
  loads(): LoadGraph;
  /** Local modules the app's entry reaches through imports (what it can render). */
  modules(): ModuleGraph;
  /** scan-literals over the scan spec, with hits. */
  literalScan(): LiteralScan;
}

export type Check = (ctx: AppContext) => CheckOutput;

export const CHECK_ORDER: CheckId[] = [...LINT_CHECK_IDS];

/** The pass that introduces each check: `--pass n` runs every check whose pass is at most n. */
export const PASS_OF: Record<CheckId, PassNumber> = {
  resolution: 1,
  wiring: 1,
  literals: 1,
  names: 1,
  shell: 2,
  structure: 3,
};

export const PACKAGE_NAME = "@codecaine-ai/design-system";
export const MAX_LINES = 400;
