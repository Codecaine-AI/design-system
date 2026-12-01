import { Html } from "@effect/ui/html"
import { Schema } from "effect"

export const TopbarProps = Schema.Struct({
  title: Schema.String,
  /** Renders the actions slot, right-aligned. */
  showActions: Schema.Boolean
})

/** The page title (`h1`) and the topbar buttons. */
export const Topbar = Html.component({
  name: "Topbar",
  props: TopbarProps,
  model: Schema.Null,
  message: Schema.Never,
  slots: ["actions"]
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.header.class("ds-topbar").children(
      h.h1.class("ds-topbar-title").children(h.props.title),
      h.props.showActions && h.div.class("ds-topbar-actions").children(h.slots.actions)
    )
})
