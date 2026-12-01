import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { NoteEditor } from "../../notes/components/NoteEditor.ts";

// A view function is not a Component: it may live anywhere.
const Panel = <M>(h: Html.H<M>) => h.section.class("panel bg-panel rounded-pill");

export const NotePage = Html.component({
  name: "NotePage",
  model: Schema.Struct({}),
}).make({
  init: () => ({}),
  view: (h) => Panel(h).children(NoteEditor(h, { key: "editor" })),
});
