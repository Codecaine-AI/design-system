/**
 * Environment settings, read through Effect Config (never process.env directly).
 *
 *   envSetting(name)   the variable's value, or undefined when it is unset or empty
 *
 * Config reads an empty variable as unset, so a tool treats `X=` like no X.
 */
import { Config, Effect, Option } from "effect";

/** The value of the environment variable `name`, or undefined when it is unset or empty. */
export const envSettingEffect = (name: string): Effect.Effect<string | undefined> =>
  Config.String(name).pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
    Effect.map((value) => (value === "" ? undefined : value)),
    Effect.orElseSucceed(() => undefined),
  );

/** envSettingEffect for synchronous callers. */
export function envSetting(name: string): string | undefined {
  return Effect.runSync(envSettingEffect(name));
}
