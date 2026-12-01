import { Html } from "@effect/ui/html";
import { Schema } from "effect";

export const Left = Html.component({ name: "Left", model: Schema.Struct({}) }).make({ init: () => ({}), view: (h) => h.span("left") });
export const Right = Html.component({ name: "Right", model: Schema.Struct({}) }).make({ init: () => ({}), view: (h) => h.span("right") });
