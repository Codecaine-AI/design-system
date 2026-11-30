import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unclassifiedEnvNames } from "./preflight.ts";

test("CLI source has an isolation class for each environment input", () => {
  expect(unclassifiedEnvNames(join(import.meta.dir, "../../scripts"))).toEqual([]);
});

function classify(source: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "ds-env-inputs-"));
  try {
    writeFileSync(join(dir, "fixture.ts"), source);
    return unclassifiedEnvNames(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("classification follows environment aliases and destructuring without treating labels as inputs", () => {
  expect(classify(`
    const label = "DISPLAY_TEXT";
    const { READ_MODE: mode } = process.env;
    const settings = process.env; const result = settings.lowercase_option;
    Object.assign(process.env, { OTHER_OPTION: "present" });
  `)).toEqual(["OTHER_OPTION", "READ_MODE", "lowercase_option"]);
});

test("classification ignores local objects that share an environment binding's name", () => {
  expect(classify(`
    function cli(env: Record<string, string | undefined> = process.env) {
      console.log(env.ACTUAL_OPTION);
      {
        const env = { preview: true };
        console.log(env.preview);
      }
      console.log(env.AFTER_BLOCK);
    }
    const env = { enabled: true };
    console.log(env.enabled);
  `)).toEqual(["ACTUAL_OPTION", "AFTER_BLOCK"]);
});

test("classification follows an environment object through multiple variable bindings", () => {
  expect(classify(`
    const original = Bun.env;
    const inherited = original;
    const options = inherited;
    console.log(options?.["CHAIN_OPTION"]);
    const { ALIAS_MODE: mode } = options;
  `)).toEqual(["ALIAS_MODE", "CHAIN_OPTION"]);
});

test("optional host reads and local function and switch bindings stay distinct", () => {
  expect(classify(`
    const settings = process.env;
    const cb = function settings() { return settings.LOCAL_FUNCTION; };
    switch (kind) {
      case 1: const settings = local; console.log(settings.LOCAL_CASE); break;
    }
    console.log(process?.env.HOST_OPTION, Bun?.env.OTHER_HOST_OPTION, settings.OUTER);
  `)).toEqual(["HOST_OPTION", "OTHER_HOST_OPTION", "OUTER"]);
});
