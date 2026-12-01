import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const Badge = Html.component({ name: "Badge", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.div.class("text-ui-sm").children("Badge"),
});
