import { TestHost } from "@effect/ui/testing"
import { Effect } from "effect"

/** Runs a Story or Play test on a fresh TestHost. */
export const run = (effect: Effect.Effect<unknown, unknown, any>) =>
  Effect.runPromise(effect.pipe(Effect.scoped, Effect.provide(TestHost.layer())) as Effect.Effect<unknown, unknown>)
