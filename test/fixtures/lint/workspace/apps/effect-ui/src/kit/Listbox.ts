import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const Listbox = Html.component({
  name: "Listbox",
  model: Schema.Struct({ index: Schema.Number }),
}).make({
  init: () => ({ index: 0 }),
  view: (h) => h.ul.class("text-ui-sm").children(),
});
