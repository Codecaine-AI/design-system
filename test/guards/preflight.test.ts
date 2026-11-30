import { expect, test } from "bun:test";
import { join } from "node:path";
import { unclassifiedEnvNames } from "./preflight.ts";

test("CLI source has an isolation class for each environment input", () => {
  expect(unclassifiedEnvNames(join(import.meta.dir, "../../scripts"))).toEqual([]);
});
