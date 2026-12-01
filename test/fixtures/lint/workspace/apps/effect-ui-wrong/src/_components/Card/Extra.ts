import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const Extra = Html.component({ name: "Extra", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.div.class("text-ui-sm").children("Extra"),
});
