import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unclassifiedEnvNames } from "./preflight.ts";

test("CLI source has an isolation class for each environment input", () => {
  expect(unclassifiedEnvNames(join(import.meta.dir, "../../scripts"))).toEqual([]);
});

test("classification follows environment aliases and destructuring without treating labels as inputs", () => {
  const dir = mkdtempSync(join(tmpdir(), "ds-env-inputs-"));
  try {
    writeFileSync(join(dir, "fixture.ts"), [
      'const label = "DISPLAY_TEXT";',
      'const { READ_MODE: mode } = process.env;',
      'const settings = process.env; const result = settings.lowercase_option;',
      'Object.assign(process.env, { OTHER_OPTION: "present" });',
    ].join("\n"));
    expect(unclassifiedEnvNames(dir)).toEqual(["OTHER_OPTION", "READ_MODE", "lowercase_option"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
