import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const CopyButton = Html.component({ name: "CopyButton", model: Schema.Struct({}) }).make({
  init: () => ({}),
  view: (h) => h.div.class("text-ui-sm").children("CopyButton"),
});
