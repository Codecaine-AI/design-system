/**
 * An exception that plain (non-Effect) code threw: a Node or Bun call, the token build, a facade.
 * Effect.try and Effect.tryPromise keep it as `cause` in a typed error, and the caller decides:
 * handle the classes it knows, die with any other (the original error, as it was thrown).
 */
import { Data } from "effect";

export class Thrown extends Data.TaggedError("Thrown")<{ readonly cause: unknown }> {}

/** The `catch` of Effect.try and Effect.tryPromise. */
export const thrown = (cause: unknown): Thrown => new Thrown({ cause });
