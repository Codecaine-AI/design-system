import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const NoteEditor = Html.component({
  name: "NoteEditor",
  model: Schema.Struct({ body: Schema.String }),
}).make({
  init: () => ({ body: "" }),
  view: (h, model) => h.textarea.class("bg-panel text-ui-sm").value(model.body),
});
