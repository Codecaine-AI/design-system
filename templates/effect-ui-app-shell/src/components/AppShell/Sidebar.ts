import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { NavSection, showsSubnav } from "./nav.ts"
import { NavItem } from "./NavItem.ts"
import { SidebarToggle } from "./SidebarToggle.ts"
import { SubNav } from "./SubNav.ts"

export const SidebarProps = Schema.Struct({
  id: Schema.String,
  appName: Schema.String,
  sections: Schema.Array(NavSection),
  collapsed: Schema.Boolean,
  /** Toggle shortcut for the tooltip: ⌘\ or Ctrl+\. */
  shortcut: Schema.String,
  /** Renders the footer slot, usually the account card. */
  showFooter: Schema.Boolean
})

export const SidebarMessage = UiSchema.TaggedEnum({
  ToggledSidebarToggle: { collapsed: Schema.Boolean }
})

export const SidebarEvents = UiSchema.TaggedEnum({
  Toggled: { collapsed: Schema.Boolean }
})

/** The app name, the collapse button, the nav sections and the footer. */
export const Sidebar = Html.component({
  name: "Sidebar",
  props: SidebarProps,
  model: Schema.Null,
  message: SidebarMessage,
  events: SidebarEvents,
  slots: ["footer"]
}).make({
  init: () => null,
  update: {
    ToggledSidebarToggle: ($, { collapsed }) => $.emit(SidebarEvents.Toggled({ collapsed }))
  },
  view: (h) => {
    const { id, appName, sections, collapsed, shortcut, showFooter } = h.props
    return h.aside.class("ds-sidebar").attrs({ id, "aria-label": "Sidebar" }).children(
      h.div.class("ds-sidebar-header").children(
        h.span.class("ds-sidebar-title").children(appName),
        SidebarToggle(h, {
          props: { collapsed, controls: id, shortcut },
          onEmit: {
            Toggled: ({ collapsed }) => SidebarMessage.ToggledSidebarToggle({ collapsed })
          }
        })
      ),
      h.div.class("ds-sidebar-body").children(
        sections.map((section) => {
          const headingId = `${id}-${section.id}-heading`
          return h.nav.key(section.id).class("ds-nav").attrs({
            "data-placement": section.placement === "end" ? "end" : undefined,
            "aria-label": section.showHeading ? undefined : section.label,
            "aria-labelledby": section.showHeading ? headingId : undefined
          }).children(
            section.showHeading === true &&
              h.p.key("heading").class("ds-nav-heading").id(headingId).children(section.label),
            ...section.items.flatMap((item) => [
              NavItem(h, { key: item.id, props: { item, collapsed } }),
              showsSubnav(item) &&
                SubNav(h, { key: item.id, props: { label: item.label, items: item.children ?? [] } }),
              item.dividerAfter === true && h.hr.key(`${item.id}-divider`).class("ds-sidebar-divider")
            ])
          )
        })
      ),
      showFooter && h.div.class("ds-sidebar-footer").children(h.slots.footer)
    )
  }
})
