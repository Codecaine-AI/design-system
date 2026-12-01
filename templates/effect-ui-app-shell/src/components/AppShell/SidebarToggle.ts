import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { StrokeSvg } from "../Icon.ts"

export const SidebarToggleProps = Schema.Struct({
  collapsed: Schema.Boolean,
  /** Id of the sidebar this button collapses. */
  controls: Schema.String,
  /** Shortcut text for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: Schema.String
})

export const SidebarToggleMessage = UiSchema.TaggedEnum({ ClickedToggle: {} })

/** Asks for the other sidebar state. The payload is the state asked for. */
export const SidebarToggleEvents = UiSchema.TaggedEnum({
  Toggled: { collapsed: Schema.Boolean }
})

/** The collapse button at the right end of the sidebar header. */
export const SidebarToggle = Html.component({
  name: "SidebarToggle",
  props: SidebarToggleProps,
  model: Schema.Null,
  message: SidebarToggleMessage,
  events: SidebarToggleEvents
}).make({
  init: () => null,
  update: {
    ClickedToggle: ($) => $.emit(SidebarToggleEvents.Toggled({ collapsed: !$.props.collapsed }))
  },
  view: (h) => {
    const { collapsed, controls, shortcut } = h.props
    return h.button.class("ds-shell-icon-button", "ds-sidebar-toggle").attrs({
      type: "button",
      "aria-label": "Toggle sidebar",
      "aria-expanded": collapsed ? "false" : "true",
      "aria-controls": controls,
      "aria-keyshortcuts": "Meta+\\ Control+\\",
      title: `${collapsed ? "Expand" : "Collapse"} sidebar (${shortcut})`
    }).on("click", SidebarToggleMessage.ClickedToggle()).children(
      StrokeSvg(h).children(
        h.rect.attrs({ x: "3", y: "3", width: "18", height: "18", rx: "2" }),
        h.path.attr("d", "M9 3v18"),
        h.path.class("ds-sidebar-toggle-arrow").attr("d", "m16 9-3 3 3 3")
      )
    )
  }
})
