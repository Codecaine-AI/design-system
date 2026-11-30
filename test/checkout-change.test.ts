import { expect, test } from "bun:test";
import { checkoutChange } from "../scripts/lib/use-app/log.ts";

test("checkout change reports the omitted path when six paths appear", () => {
  const repo = { dir: "/app", head: "abc123" };
  const gained = Array.from({ length: 6 }, (_, i) => `?? new-${i + 1}`);
  const message = checkoutChange({ ...repo, status: [] }, { ...repo, status: gained });

  expect(message).toEndWith('now "?? new-5", and 1 more');
});

test("five gained and five lost paths are all shown", () => {
  const repo = { dir: "/app", head: "abc123" };
  const before = Array.from({ length: 5 }, (_, i) => `?? old-${i + 1}`);
  const after = Array.from({ length: 5 }, (_, i) => `?? new-${i + 1}`);
  const message = checkoutChange({ ...repo, status: before }, { ...repo, status: after });

  expect(message).toContain('now "?? new-5"');
  expect(message).toEndWith('no longer "?? old-5"');
});
