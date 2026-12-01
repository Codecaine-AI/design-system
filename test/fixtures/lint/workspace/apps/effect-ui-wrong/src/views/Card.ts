import type { Html } from "@effect/ui/html";

// A view function, not a Component: `Html.component(` in a comment or "Html.component(" in a string does not count.
export const Card = <M>(h: Html.H<M>) => h.section.class("bg-panel");
