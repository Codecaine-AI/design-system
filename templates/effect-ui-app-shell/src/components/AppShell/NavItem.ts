import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Icon } from "../Icon.ts"
import { NavItemConfig } from "./nav.ts"

export const NavItemProps = Schema.Struct({
  item: NavItemConfig,
  /** In the icon rail the label is hidden, so the row carries a native tooltip. */
  collapsed: Schema.Boolean
})

/** A top-level row of the sidebar nav. */
export const NavItem = Html.component({
  name: "NavItem",
  props: NavItemProps,
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { item, collapsed } = h.props
    return h.a.class("ds-nav-item").attrs({
      href: item.href,
      "aria-current": item.current ? "page" : undefined,
      "data-active": item.active && !item.current ? "true" : undefined,
      title: collapsed ? item.label : undefined
    }).children(
      item.icon !== undefined &&
        h.span.class("ds-nav-icon").attr("aria-hidden", "true").children(Icon(h, item.icon)),
      h.span.class("ds-nav-label").children(item.label)
    )
  }
})
