import type { View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { NavItemConfig, showsSubnav } from "./nav.ts"

export const SubNavProps = Schema.Struct({
  /** Name of the parent row; labels the group. */
  label: Schema.String,
  items: Schema.Array(NavItemConfig)
})

// One group of rows, and the group under a row that holds the page, for a
// third level and deeper.
const group = (
  h: Html.H<never>,
  label: string,
  items: ReadonlyArray<NavItemConfig>,
  key = "group"
): View.Content<never> =>
  h.div.key(key).class("ds-subnav").attrs({ role: "group", "aria-label": label }).children(
    items.flatMap((item) => [
      h.a.key(item.id).class("ds-subnav-item").attrs({
        href: item.href,
        "aria-current": item.current ? "page" : undefined,
        "data-active": item.active && !item.current ? "true" : undefined
      }).children(item.label),
      showsSubnav(item) && group(h, item.label, item.children ?? [], `${item.id}-subnav`)
    ])
  )

/** Rows under the sidebar row that holds the current page. Nests for a third level. */
export const SubNav = Html.component({
  name: "SubNav",
  props: SubNavProps,
  model: Schema.Null,
  message: Schema.Never
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => group(h, h.props.label, h.props.items)
})
