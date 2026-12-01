/**
 * The styled Effect UI wrappers in effect-ui/ pass lint:apps as an app's own
 * kit/ folder would: the .ts Component layout (PascalCase files in kit/, one
 * Component each) and no literals. Their behavior and React parity tests
 * run in effect-ui/ with its own dependencies (`bun test` there).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { loadDesignSystem, type DesignSystemBuild } from "../scripts/lib/lint/design-system";
import { lint, materialize, type Workspace } from "./lint-support";
import { PKG } from "./support";

let ws: Workspace;
let ds: DesignSystemBuild;

beforeAll(() => {
  ws = materialize();
  ds = loadDesignSystem();
  // The effect-ui fixture app gets the wrappers as src/kit/, and their icon data beside it.
  const app = join(ws.root, "apps/effect-ui/src");
  cpSync(join(PKG, "effect-ui/kit"), join(app, "kit"), { recursive: true });
  cpSync(join(PKG, "effect-ui/icons.ts"), join(app, "icons.ts"));
});
afterAll(() => ws?.cleanup());

describe("effect-ui wrappers in an app", () => {
  test("pass every lint:apps check", () => {
    const [report] = lint(ws, ds, ["effect-ui"]).apps;
    const failed = report.checks
      .filter((c) => c.status === "fail")
      .map((c) => [c.id, c.violations.map((v) => `${v.file}:${v.line} ${v.message}`)]);
    expect(failed).toEqual([]);
  });
});
