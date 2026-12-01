import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { AppShell } from "#components/AppShell.ts";
import { NotePage } from "./pages/notes/NotePage.ts";
import { AppRoute } from "./routes.ts";

// The root: an entry file, so it may define a Component outside components/.
export const App = Html.component({
  name: "App",
  model: Schema.Struct({ route: AppRoute }),
}).make({
  init: () => ({ route: "index" as const }),
  view: (h) => AppShell(h, { props: { title: "Effect UI" }, slots: { main: NotePage(h, { key: "note" }) } }),
});
