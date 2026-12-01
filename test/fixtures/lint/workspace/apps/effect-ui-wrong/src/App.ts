import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const App = Html.component({ name: "App", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.div.class("text-ui-sm").children("App"),
});
