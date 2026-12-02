/**
 * Write destinations for the rollout tools: one validator every tool calls before it creates or
 * changes anything (output dirs, report files, pack destinations, codemod targets).
 *
 *   canonicalPath(p)       realpath of the nearest existing ancestor, plus the part that does not exist yet
 *   isWithin(p, dir)       directory identity (device + inode) up the canonical path, so a case variant,
 *                          the firmlink spelling (/System/Volumes/Data/Users/...) or a symlink still counts
 *   safeOutputPath(p, o)   the canonical destination; refuses the owner's tree unless `root` is an owner
 *                          root (OWNER_ROOTS), and the owner's private dirs (OWNER_PRIVATE) always
 *   safeAppId(id)          an app id that is safe as one path segment (the registry id pattern)
 *   safeSegment(name)      any other user-supplied path segment (set names, route ids)
 *   safeChildPath(b, ...s) a nested destination under a validated base: every segment safe, no symlinked
 *                          component on the way, never the owner's tree (for every nested output write)
 *   safeTempBase()         os.tmpdir(), canonical and validated, for mkdtemp callers (TMPDIR is inherited)
 *
 * Only the owner's tree is refused. Writing into a checkout in the mirror (`pack --out <app>/vendor`)
 * is intended.
 */
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readlinkSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";

import { HOME_FORBIDDEN, OWNER_PRIVATE, OWNER_ROOTS, OWNER_TREE } from "./owner";
import { SYSTEM_BIN, SYSTEM_PATH } from "./system-bin";
import { Data, Effect, Schema } from "effect"
import { thrown } from "./thrown";

export { OWNER_TREE };

/** Whether `root` is one of the owner's roots (OWNER_ROOTS under `owner`): the run is the owner's own. */
export function isOwnerRoot(root: string, owner: string = OWNER_TREE): boolean {
  return OWNER_ROOTS.some((rel) => sameDir(root, rel ? join(owner, rel) : owner));
}

/** The owner's private dirs (OWNER_PRIVATE under `owner`): hidden from and unwritable by every run. */
export function ownerPrivateDirs(owner: string = OWNER_TREE): string[] {
  return OWNER_PRIVATE.map((rel) => join(owner, rel));
}

/** Why `path` may not be written for a run with `root` (undefined: not an owner run), or null. */
function ownerRefusal(path: string, root: string | undefined, owner: string): string | null {
  const ownerRun = root !== undefined && isOwnerRoot(root, owner);
  if (!ownerRun) return isWithin(path, owner) ? "the owner's tree" : null;
  const priv = ownerPrivateDirs(owner).find((dir) => isWithin(path, dir));
  return priv ? `the owner's private dir ${priv}` : null;
}

/** A destination, a temp base or a path segment the tools refuse. */
export class UnsafePathError extends Data.TaggedError("UnsafePathError")<{ readonly message: string }> {}

const unsafe = (message: string) => new UnsafePathError({ message });

let cachedHome: string | undefined;

/**
 * The real user's home, from the user database, never from $HOME (under bun, os.userInfo().homedir and
 * os.homedir() both return $HOME). macOS: `id -P` (the passwd entry, field 9), else `dscl`; elsewhere
 * `getent passwd`. Read once and cached. Throws when no lookup works: every check that protects the home
 * fails closed rather than guarding the wrong directory.
 */
export function realHome(): string {
  return Effect.runSync(realHomeEffect);
}

export const realHomeEffect = Effect.gen(function* () {
  if (cachedHome) return cachedHome;
  const run = (cmd: string, args: string[]) => {
    if (!existsSync(cmd)) return "";
    const result = spawnSync(cmd, args, { encoding: "utf8", timeout: 5_000, env: { PATH: SYSTEM_PATH } });
    return result.status === 0 && !result.error ? (result.stdout ?? "").trim() : "";
  };
  const uid = String(process.getuid?.() ?? "");
  const candidates = [
    () => run(SYSTEM_BIN.id, ["-P"]).split(":")[8],
    () => {
      const name = run(SYSTEM_BIN.id, ["-un"]);
      return name ? /^NFSHomeDirectory:\s*(\S.*)$/m.exec(run(SYSTEM_BIN.dscl, [".", "-read", `/Users/${name}`, "NFSHomeDirectory"]))?.[1] : undefined;
    },
    () => (uid ? run("/usr/bin/getent", ["passwd", uid]).split(":")[5] : undefined),
  ];
  for (const candidate of candidates) {
    const home = candidate()?.trim();
    if (home && isAbsolute(home)) return (cachedHome = home);
  }
  return yield* unsafe("cannot read the real home directory from the user database (id -P, dscl, getent all failed)");
});

/** Registry app ids: lowercase letters, digits and hyphens, starting with a letter or digit. */
export const APP_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** Other path segments a user names on the command line (snapshot sets, route ids). */
export const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The real path `path` names: realpath of its nearest existing ancestor, joined with the components
 * that do not exist yet. A dangling symlink on the way is followed to its target (a write through it
 * would land there). Throws on a symlink loop.
 */
export function canonicalPath(path: string): string {
  return Effect.runSync(canonicalPathEffect(path));
}

export const canonicalPathEffect = (path: string): Effect.Effect<string, UnsafePathError> => Effect.gen(function* () {
  let current = resolve(path);
  const rest: string[] = [];
  for (let hops = 0; ; hops++) {
    if (hops > 64) return yield* unsafe(`${path}: too many symlinks`);
    if (existsSync(current)) {
      const real = yield* realpathOf(current);
      return rest.length ? join(real, ...rest.reverse()) : real;
    }
    const link = symlinkTarget(current);
    if (link !== undefined) {
      current = resolve(dirname(current), link);
      continue;
    }
    const parent = dirname(current);
    if (parent === current) return join(current, ...rest.reverse());
    rest.push(basename(current));
    current = parent;
  }
});

/** The target of `path` when it is a symlink, else undefined (also when it does not exist at all). */
function symlinkTarget(path: string): string | undefined {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * realpathSync, except for an existing path realpath may not open: a TCC-protected dir (~/Library/Cookies
 * gives EPERM) or a Unix socket (EOPNOTSUPP). Such a path that is not itself a symlink is its canonical
 * parent plus its own name.
 */
function realpathOf(path: string): Effect.Effect<string> {
  return Effect.try({ try: () => realpathSync(path), catch: thrown }).pipe(
    Effect.catch(({ cause }) => {
      const error = cause as NodeJS.ErrnoException;
      const parent = dirname(path);
      // Any other failure is not a path the tools can reason about: it stays a defect, as thrown.
      if (!["EPERM", "EACCES", "EOPNOTSUPP"].includes(error.code ?? "") || parent === path || lstatSync(path).isSymbolicLink()) return Effect.die(error);
      return Effect.map(realpathOf(parent), (real) => join(real, basename(path)));
    }),
  );
}

function identity(path: string): string | null {
  try {
    const stat = statSync(path);
    return `${stat.dev}:${stat.ino}`;
  } catch {
    return null;
  }
}

function lexicallyInside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

/**
 * Whether `path` is `dir` or inside it. Compares directory identity (device and inode) of every
 * existing ancestor of the canonical path with `dir`, so the case-insensitive spelling, the firmlink
 * spelling and symlinked routes all count. Falls back to canonical paths when `dir` does not exist.
 */
export function isWithin(path: string, dir: string): boolean {
  const target = identity(dir);
  const canonical = canonicalPath(path);
  if (target === null) return lexicallyInside(canonical, canonicalPath(dir));
  for (let current = canonical; ; current = dirname(current)) {
    if (identity(current) === target) return true;
    if (dirname(current) === current) return false;
  }
}

/** Whether `a` and `b` name the same existing directory (or the same canonical path when missing). */
export function sameDir(a: string, b: string): boolean {
  const ia = identity(a);
  return ia !== null ? ia === identity(b) : canonicalPath(a) === canonicalPath(b);
}

export const SafeOutputOptions = Schema.Struct({
  /** The run's --root. Writes inside the owner's tree are allowed only when root is an owner root (OWNER_ROOTS). */
  root: Schema.mutableKey(Schema.optional(Schema.String)),
  /** Names the destination in errors ("--out-dir", "pack --out"). */
  label: Schema.mutableKey(Schema.optional(Schema.String)),
  /** The owner's tree; tests pass a temp dir. Default OWNER_TREE. */
  ownerTree: Schema.mutableKey(Schema.optional(Schema.String))
})
export type SafeOutputOptions = typeof SafeOutputOptions.Type

/**
 * Validates a destination before anything is created there and returns its canonical path. Refuses
 * the owner's tree (directly, through a symlink, a case variant or the firmlink spelling) unless
 * `root` is an owner root (OWNER_ROOTS), and the owner's private dirs (OWNER_PRIVATE) in every run.
 */
export function safeOutputPath(dest: string, opts: SafeOutputOptions = {}): string {
  return Effect.runSync(safeOutputPathEffect(dest, opts));
}

export const safeOutputPathEffect = Effect.fn("safeOutputPath")(function* (dest: string, opts: SafeOutputOptions) {
  const owner = opts.ownerTree ?? OWNER_TREE;
  const label = opts.label ?? "output path";
  if (!dest) return yield* unsafe(`${label} is empty`);
  const canonical = yield* canonicalPathEffect(dest);
  const refused = ownerRefusal(canonical, opts.root, owner);
  if (refused) return yield* unsafe(`${label} ${dest} resolves into ${refused} (${canonical}); write into the mirror or a temp dir`);
  return canonical;
});

/** `id` when it is a registry app id; throws otherwise (so `<out>/<id>/...` can never climb out). */
export function safeAppId(id: string): string {
  return Effect.runSync(
    typeof id === "string" && APP_ID_PATTERN.test(id) ? Effect.succeed(id) : Effect.fail(unsafe(`app id ${JSON.stringify(id)} does not match ${APP_ID_PATTERN}`)),
  );
}

/** `name` when it is safe as one path segment (no separators, no leading dot, no traversal). */
export function safeSegment(name: string, label = "name"): string {
  return Effect.runSync(safeSegmentEffect(name, label));
}

/** Why `name` is not one safe path segment, or null when it is. */
export function segmentRefusal(name: unknown, label = "name"): string | null {
  return typeof name === "string" && SEGMENT_PATTERN.test(name) ? null : `${label} ${JSON.stringify(name)} does not match ${SEGMENT_PATTERN}`;
}

const safeSegmentEffect = (name: string, label: string): Effect.Effect<string, UnsafePathError> => {
  const refusal = segmentRefusal(name, label);
  return refusal === null ? Effect.succeed(name) : Effect.fail(unsafe(refusal));
};

export const SafeChildBase = Schema.Struct({
  /** The output dir the nested path lives under (validated with safeOutputPath here). */
  base: Schema.mutableKey(Schema.String),
  /** The run's --root (as for safeOutputPath: the owner's tree is allowed only when root is an owner root). */
  root: Schema.mutableKey(Schema.optional(Schema.String)),
  /** The owner's tree; tests pass a temp dir. Default OWNER_TREE. */
  ownerTree: Schema.mutableKey(Schema.optional(Schema.String)),
  /** Names the destination in errors. */
  label: Schema.mutableKey(Schema.optional(Schema.String))
})
export type SafeChildBase = typeof SafeChildBase.Type

/**
 * The destination `<base>/<segment>/.../<segment>` for a nested output write (snapshot shots, verify
 * results, logs). `base` is validated like safeOutputPath; each segment must pass safeSegment (no
 * separators, no traversal, no leading dot); every component that already exists on the way must be a
 * real directory, never a symlink (lstat, so a link planted after the base was validated is refused, the
 * way O_NOFOLLOW would), and the last one may be a regular file but never a symlink. The result is
 * refused when it lands in the owner's tree. Returns the path; the caller creates it.
 */
export function safeChildPath(base: string | SafeChildBase, ...segments: string[]): string {
  return Effect.runSync(safeChildPathEffect(base, segments));
}

/** What lstat finds at `path`, without following a symlink. */
function pathKind(path: string): "link" | "dir" | "file" | "missing" {
  try {
    const stat = lstatSync(path);
    return stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "file";
  } catch {
    return "missing";
  }
}

const safeChildPathEffect = Effect.fn("safeChildPath")(function* (base: string | SafeChildBase, segments: string[]) {
  const opts: SafeChildBase = typeof base === "string" ? { base } : base;
  const label = opts.label ?? "output path";
  const owner = opts.ownerTree ?? OWNER_TREE;
  if (segments.length === 0) return yield* unsafe(`${label}: no path segments under ${opts.base}`);
  const root = yield* safeOutputPathEffect(opts.base, { root: opts.root, ownerTree: owner, label });
  for (const segment of segments) yield* safeSegmentEffect(segment, `${label} segment`);
  let current = root;
  if (pathKind(root) === "link") return yield* unsafe(`${label}: ${root} is a symlink`);
  if (pathKind(root) === "file") return yield* unsafe(`${label}: ${root} is not a directory`);
  let missing = pathKind(root) === "missing";
  for (const [i, segment] of segments.entries()) {
    current = join(current, segment);
    if (missing) continue;
    const found = pathKind(current);
    if (found === "link") return yield* unsafe(`${label}: ${current} is a symlink; refusing to write through it`);
    if (found === "file" && i < segments.length - 1) return yield* unsafe(`${label}: ${current} is a file, not a directory`);
    if (found === "missing") missing = true;
  }
  const refused = ownerRefusal(current, opts.root, owner);
  if (refused) return yield* unsafe(`${label} ${current} resolves into ${refused}`);
  return current;
});

export const SafeTempOptions = Schema.Struct({
  /** The temp base to check; default os.tmpdir() (which honors an inherited TMPDIR). */
  tmp: Schema.mutableKey(Schema.optional(Schema.String)),
  /** The real home; default from the user database (not $HOME). */
  home: Schema.mutableKey(Schema.optional(Schema.String)),
  /** The owner's tree; tests pass a temp dir. Default OWNER_TREE. */
  ownerTree: Schema.mutableKey(Schema.optional(Schema.String))
})
export type SafeTempOptions = typeof SafeTempOptions.Type

/**
 * The base dir for mkdtemp callers (scratch dirs, staging, npm HOME): os.tmpdir() made canonical, which
 * must be an existing directory outside the owner's tree, not the real home itself, and not inside
 * ~/Library or a credential store under it (HOME_FORBIDDEN). An inherited TMPDIR can point anywhere, so
 * every `mkdtempSync(join(tmpdir(), ...))` in the tools goes through this instead.
 */
export function safeTempBase(opts: SafeTempOptions = {}): string {
  return Effect.runSync(safeTempBaseEffect(opts));
}

export const safeTempBaseEffect = Effect.fn("safeTempBase")(function* (opts: SafeTempOptions) {
  const given = opts.tmp ?? tmpdir();
  const home = opts.home ?? (yield* realHomeEffect);
  const owner = opts.ownerTree ?? OWNER_TREE;
  if (!given) return yield* unsafe("temp base is empty");
  const canonical = yield* canonicalPathEffect(given);
  if (!existsSync(canonical) || !statSync(canonical).isDirectory()) return yield* unsafe(`temp base ${given} (${canonical}) is not an existing directory`);
  if (isWithin(canonical, owner)) return yield* unsafe(`temp base ${given} resolves into the owner's tree (${canonical}); unset TMPDIR or point it at a system temp dir`);
  if (sameDir(canonical, home)) return yield* unsafe(`temp base ${given} is the home directory itself`);
  for (const rel of HOME_FORBIDDEN) {
    const dir = join(home, rel);
    if (isWithin(canonical, dir)) return yield* unsafe(`temp base ${given} resolves into ${dir}; unset TMPDIR or point it at a system temp dir`);
  }
  return canonical;
});
