import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AppShell } from "#components/AppShell.ts";

// Imports the shell but renders only a list of its name: nothing calls AppShell(h, …).
const SHELLS = [AppShell.name];

export const App = Html.component({ name: "App", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.p(SHELLS.join(", ")),
});
