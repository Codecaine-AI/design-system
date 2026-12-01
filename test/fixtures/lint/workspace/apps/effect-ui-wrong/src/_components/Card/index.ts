import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const Card = Html.component({ name: "Card", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.div.class("text-ui-sm").children("Card"),
});
