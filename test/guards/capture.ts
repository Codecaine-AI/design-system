/**
 * bun --no-env-file test/guards/capture.ts
 * Prints the temp capture directory. Compare two directories with diff -r.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main as build } from "../../scripts/build.ts";
import { safeTempBase } from "../../scripts/lib/safe-paths.ts";
import { toolOutputDir } from "../../scripts/lib/output-dir.ts";
import { readJson, PKG } from "../support.ts";
import { appEntry } from "../lint-support.ts";
import { captureEnv } from "./preflight.ts";
import { Effect, Data } from "effect";

/** A failure of capture.ts: the message names what went wrong. */
class CaptureGuardError extends Data.TaggedError("CaptureGuardError")<{ readonly message: string }> {}

const fixtures = join(PKG, "test/fixtures");

function runCapture(scratch: string) {
  return Effect.runSync(Effect.gen(function* () {
    const scripts = join(PKG, "scripts");
    const env = captureEnv(scripts, scratch);
    const root = join(scratch, "workspace");
    const result = join(scratch, "capture");
    mkdirSync(result);
    const normalize = (text: string) => text.replaceAll(scratch, "<scratch>");
    const run = (script: string, args: string[], expectedExit: number) => {
      const { exitCode, stdout, stderr } = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(scripts, script), "--root", root, ...args],
        { cwd: scratch, env },
      );
      const output = { exitCode, stdout: normalize(stdout.toString()), stderr: normalize(stderr.toString()) };
      return Effect.runSync(exitCode === expectedExit ? Effect.succeed(output) : Effect.fail(new CaptureGuardError({ message: `${script}: ${JSON.stringify(output)}` })));
    };
    const save = (name: string, value: unknown) => writeFileSync(join(result, name), JSON.stringify(value, null, 2) + "\n");

    const app = appEntry({ id: "unconnected", root: "app", entryStylesheet: "app/src/index.css" });
    cpSync(join(fixtures, "lint/workspace/apps/unconnected"), join(root, "app"), { recursive: true });
    const registry = join(root, "registry.json");
    writeFileSync(registry, JSON.stringify({ version: 1, apps: [{ ...app, checks: {} }] }));
    const invalid = run("registry-check.ts", ["--registry", registry], 1);
    const expectedDiagnostics = [
      ...["resolution", "wiring", "literals", "names", "shell", "structure"].map((id) => `unconnected: checks.${id} is missing`),
      "registry: 1 apps (0 runnable), root <scratch>/workspace: 6 problem(s)",
    ].join("\n") + "\n";
    if (invalid.stderr || invalid.stdout !== expectedDiagnostics) return yield* new CaptureGuardError({ message: `unexpected registry diagnostics: ${JSON.stringify(invalid)}` });
    save("registry.json", invalid);

    writeFileSync(registry, JSON.stringify({ version: 1, apps: [app] }));
    for (const pass of [1, 2, 3]) {
      const lint = run("lint-apps.ts", ["--registry", registry, "--json", "--pass", String(pass)], 1);
      const report = JSON.parse(lint.stdout);
      // These two fields report the checkout identity. Keep the token hash and the rest of the report.
      const { commit, dirty } = report.designSystem;
      if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit) || typeof dirty !== "boolean")
        return yield* new CaptureGuardError({ message: "lint report has invalid checkout metadata" });
      // Mask just the two scalar values. Keep whitespace, key order and all other CLI bytes.
      const stdout = lint.stdout.replace(/("commit"\s*:\s*")[0-9a-f]{40}(")/, "$1<commit>$2")
        .replace(/("dirty"\s*:\s*)(true|false)/, '$1"<dirty>"');
      save(`lint-pass-${pass}.json`, { ...lint, stdout });
    }

    const progress = join(fixtures, "progress");
    for (const name of ["STATE.md", "registry.json", "lint.json"]) cpSync(join(progress, name), join(root, name));
    const lintPath = join(root, "lint.json");
    const report = JSON.parse(readFileSync(lintPath, "utf8"));
    writeFileSync(lintPath, JSON.stringify({ ...report, root, designSystem: null }));
    const progressOut = join(scratch, "progress");
    save("progress.json", run("progress.ts", [
      "--registry", registry, "--state", join(root, "STATE.md"), "--lint-json", lintPath, "--out-dir", progressOut,
    ], 0));
    for (const name of ["progress.md", "progress.html"]) {
      const content = readFileSync(join(progressOut, name), "utf8");
      const stable = normalize(content).replace(
        /Generated \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z(?= for root| · root)/,
        "Generated <timestamp>",
      );
      writeFileSync(join(result, name), stable);
    }

    // Compare the static package payload declared in the manifest. The npm pack CLI itself
    // requires Seatbelt. This projection does not run a replacement packer on Linux.
    if (build(["--check"], PKG) !== 0) return yield* new CaptureGuardError({ message: "package build is stale" });
    const manifest = readJson("package.json");
    const packageDir = join(result, "package");
    mkdirSync(packageDir);
    for (const name of ["package.json", "LICENSE", ...manifest.files]) {
      cpSync(join(PKG, name), join(packageDir, name), { recursive: true, filter: (path) => {
        const base = path.split("/").at(-1);
        return base !== "node_modules" && base !== ".DS_Store" && !base?.startsWith(".env");
      } });
    }
    return result;
  }));
}

if (import.meta.main) {
  const scratch = mkdtempSync(join(toolOutputDir(safeTempBase()), "ds-guard-"));
  // A failed capture removes its scratch dir, then fails with the original error.
  const capture = Effect.try({ try: () => runCapture(scratch), catch: (error) => error }).pipe(
    Effect.tapError(() => Effect.sync(() => rmSync(scratch, { recursive: true, force: true }))),
    Effect.orDie,
  );
  console.log(Effect.runSync(capture));
}
