/**
 * Shapes shared by design:score: the app config, the checks, findings and the scorecard.
 */
import type { JudgeSummary } from "./judge";
import { Schema } from "effect"


export const Severity = Schema.Literals(["fail", "warn"])
export type Severity = typeof Severity.Type
export const CheckStatus = Schema.Literals(["pass", "warn", "fail", "n/a"])
export type CheckStatus = typeof CheckStatus.Type
export const Layer = Schema.Literals(["static", "runtime", "motion", "judge"])
export type Layer = typeof Layer.Type

export const Box = Schema.Struct({
  x: Schema.mutableKey(Schema.Number),
  y: Schema.mutableKey(Schema.Number),
  w: Schema.mutableKey(Schema.Number),
  h: Schema.mutableKey(Schema.Number)
})
export type Box = typeof Box.Type

/** One way to reach a page state. Exactly one verb per step. */
export const Action = Schema.Struct({
  click: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  hover: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  press: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  focus: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  waitFor: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  wait: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  /** Scroll this selector into view (block: center). */
  scrollTo: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Mouse to an absolute viewport point: [x, y]. */
  mouse: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Tuple([Schema.Number, Schema.Number])))),
  /** Scroll an element (e.g. the app's main scroller) to a top offset: [selector, px]. */
  scroll: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Tuple([Schema.String, Schema.Number])))),
  /** Fail the page when the step's selector is missing (default true). */
  required: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type Action = typeof Action.Type

export const PageSpec = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.String),
  /** Selector to wait for after load. */
  waitFor: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /**
   * How long (ms) to wait for `waitFor`. Default 15000. Raise it only for a page that is slow in the
   * scorer's headless browser and fast for a person, such as WebGL drawn by the software renderer.
   */
  waitForTimeoutMs: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  actions: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Action)))),
  /** Extra wait (ms) after actions, before measuring. Default config.settleMs. */
  settleMs: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  /** Checks to skip on this page, with the reason in `skipReason`. */
  skip: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  skipReason: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  note: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /**
   * The page may not load in every setup (it needs a service the app talks to). When loading it, its
   * waitFor or its actions fail, the page is skipped with this reason instead of erroring the run.
   */
  optional: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** R-state-shift: elements whose boxes must not change while this page's actions run. */
  shiftWatch: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /**
   * GET responses this page sees changed, for states the app's data has none of (a Session with a
   * live thread, an open Session under a Library Topic): each JSON response whose URL path is
   * `path` gets `merge`'s top-level keys, and `append`'s items pushed onto its top-level arrays.
   */
  mock: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Struct({ path: Schema.mutableKey(Schema.String), merge: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))), append: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Unknown)))))) })))))
})
export type PageSpec = typeof PageSpec.Type

/** A layout-property animation the app may keep: reported as allowed, never counted (M-layout-props). */
export const MotionAllow = Schema.Struct({
  name: Schema.mutableKey(Schema.String),
  /** CSS selector the animated element matches. */
  selector: Schema.mutableKey(Schema.String),
  /** Layout properties allowed on it. */
  props: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  reason: Schema.mutableKey(Schema.String)
})
export type MotionAllow = typeof MotionAllow.Type

export const ThemeSpec = Schema.Struct({
  /** localStorage entries set before any page script runs. */
  localStorage: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.String)))),
  /** Query parameters appended to every URL. */
  query: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.String)))),
  /** Playwright colorScheme for the context (default: the theme's name when light/dark). */
  colorScheme: Schema.mutableKey(Schema.optionalKey(Schema.Literals(["light", "dark"]))),
  /** Selector that must match once the theme is applied, e.g. html[data-theme="dark"]. */
  assert: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ThemeSpec = typeof ThemeSpec.Type

export const AppConfig = Schema.Struct({
  app: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** The app's repo, absolute or relative to the workspace root (sourceDirs resolve against it). */
  repo: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** An app that is already running. Overridden by --base-url. */
  baseUrl: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Or: start the apps.json entry with app-runner (sandboxed, own ports) and stop it afterwards. */
  registryApp: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Source dirs for the static checks, relative to `repo`. */
  sourceDirs: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** Globs (scan-literals --exclude syntax) skipped by the static checks. */
  excludes: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  themes: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(ThemeSpec))),
  viewports: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.Struct({ width: Schema.mutableKey(Schema.Number), height: Schema.mutableKey(Schema.Number) }))))),
  pages: Schema.mutableKey(Schema.mutable(Schema.Array(PageSpec))),
  /** Selectors of drag handles / grips for R-align-near-miss's handle-vs-text rule. */
  handles: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  /** Selectors whose subtree no runtime check measures (third-party embeds, iframes). */
  ignore: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  /** Default wait after load and after actions (ms). */
  settleMs: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  /** Texts that mean the page has not loaded yet (a lazy route's placeholder): measuring waits until none shows (up to 20s). */
  loading: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  /** Max findings kept per check per page variant. */
  cap: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  /** R-state-shift: extra selectors whose click opens something (besides [aria-haspopup]); max controls per page (default 16). */
  shift: Schema.mutableKey(Schema.optionalKey(Schema.Struct({ open: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))), max: Schema.mutableKey(Schema.optionalKey(Schema.Number)) }))),
  /** M-layout-props allowlist. */
  motionAllow: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(MotionAllow))))
})
export type AppConfig = typeof AppConfig.Type

/** The design areas sub-scores are grouped by. */
export const Area = Schema.Literals(["layout", "typography", "color", "motion", "interaction", "accessibility"])
export type Area = typeof Area.Type

export const Finding = Schema.Struct({
  check: Schema.mutableKey(Schema.String),
  severity: Schema.mutableKey(Severity),
  page: Schema.mutableKey(Schema.String),
  theme: Schema.mutableKey(Schema.NullOr(Schema.String)),
  viewport: Schema.mutableKey(Schema.NullOr(Schema.String)),
  selector: Schema.mutableKey(Schema.NullOr(Schema.String)),
  box: Schema.mutableKey(Schema.NullOr(Box)),
  /** Second element, for pair checks (alignment, control height). */
  other: Schema.mutableKey(Schema.optionalKey(Schema.NullOr(Schema.Struct({ selector: Schema.mutableKey(Schema.String), box: Schema.mutableKey(Box) })))),
  measured: Schema.mutableKey(Schema.String),
  expected: Schema.mutableKey(Schema.String),
  message: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  file: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  line: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  /** Crop with the element boxed, relative to the run folder. */
  crop: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Ids of the design-score/rules/ rules this check decides. */
  rules: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String)))),
  /** Grouped findings: how many elements (or rows) it stands for, and the group key (component class list). */
  count: Schema.mutableKey(Schema.optionalKey(Schema.Number)),
  group: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type Finding = typeof Finding.Type

/** A finding the config allows (M-layout-props motionAllow): shown, never counted. */
export const AllowedFinding = Schema.Struct({
  ...Finding.fields,
  allowed: Schema.mutableKey(Schema.String),
  reason: Schema.mutableKey(Schema.String)
})
export type AllowedFinding = typeof AllowedFinding.Type

// TODO(port:S-ALIAS) RawFinding stays a TypeScript type: it uses the generic type `Omit<Finding, "page" | "theme" | "viewport">`.
/** What a probe returns before page/theme/viewport are attached. */
export type RawFinding = Omit<Finding, "page" | "theme" | "viewport">;

// TODO(port:S-STRUCT) CheckResult stays a TypeScript type: it uses RawFinding, which stays a TypeScript type.
export interface CheckResult {
  findings: RawFinding[];
  /** Findings cut by the cap (per check). */
  cut?: number;
  /** Counts before the cap (the status comes from these). Default: counted from findings. */
  fails?: number;
  warns?: number;
  /** Set when the check could not run here. */
  skipped?: string;
}

export const CheckDef = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  layer: Schema.mutableKey(Layer),
  title: Schema.mutableKey(Schema.String),
  /** How it decides, in one or two sentences. */
  rule: Schema.mutableKey(Schema.String),
  /** The area sub-score it counts in (V-judge has none). */
  area: Schema.mutableKey(Schema.optionalKey(Area))
})
export type CheckDef = typeof CheckDef.Type

export const PageCheck = Schema.Struct({
  status: Schema.mutableKey(CheckStatus),
  fails: Schema.mutableKey(Schema.Number),
  warns: Schema.mutableKey(Schema.Number),
  cut: Schema.mutableKey(Schema.Number),
  note: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** The page config skips this check (`skip`). */
  skipped: Schema.mutableKey(Schema.optionalKey(Schema.Literal(true)))
})
export type PageCheck = typeof PageCheck.Type

export const Shot = Schema.Struct({
  theme: Schema.mutableKey(Schema.String),
  viewport: Schema.mutableKey(Schema.String),
  file: Schema.mutableKey(Schema.String),
  kind: Schema.mutableKey(Schema.Literals(["state", "motion", "reduced-motion"]))
})
export type Shot = typeof Shot.Type

export const PageResult = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  path: Schema.mutableKey(Schema.String),
  score: Schema.mutableKey(Schema.NullOr(Schema.Number)),
  checks: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(PageCheck))),
  shots: Schema.mutableKey(Schema.mutable(Schema.Array(Shot))),
  errors: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  /** Set when an `optional` page could not load: every check is n/a and the score is null. */
  skipped: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Per-area sub-scores for this page. */
  areas: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.NullOr(Schema.Number)))))
})
export type PageResult = typeof PageResult.Type

// TODO(port:S-STRUCT) Scorecard stays a TypeScript type: it uses a record key `CheckStatus`.
export interface Scorecard {
  tool: "design-score";
  version: 1;
  app: string;
  label: string | null;
  runId: string;
  startedAt: string;
  finishedAt: string;
  baseUrl: string;
  config: { path: string; sha256: string };
  provenance: Record<string, unknown>;
  scoring: string;
  score: number | null;
  checks: CheckDef[];
  /** Per check: how many pages pass, warn, fail, n/a. */
  checkTotals: Record<string, Record<CheckStatus, number>>;
  /** Per-area sub-scores: mean of the page area scores. */
  areas?: Record<string, number | null>;
  pages: PageResult[];
  findings: Finding[];
  /** Findings the config allows (not counted). */
  allowed?: AllowedFinding[];
  judge: JudgeSummary;
}
