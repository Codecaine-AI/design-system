import { expect, test } from "bun:test";
import { checkoutChange } from "../scripts/lib/use-app/log.ts";

test("checkout change reports the omitted path when six paths appear", () => {
  const repo = { dir: "/app", head: "abc123" };
  const gained = Array.from({ length: 6 }, (_, i) => `?? new-${i + 1}`);
  const message = checkoutChange({ ...repo, status: [] }, { ...repo, status: gained });

  expect(message).toEndWith('now "?? new-5", and 1 more');
});
