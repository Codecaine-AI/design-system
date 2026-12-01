import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Menu as KitMenu } from "@effect/ui-kit/Menu"
import { Align, Side } from "@effect/ui-kit/Positioning"
import { Schema } from "effect"
import { Icon, IconName } from "./Icon.ts"

export const MenuItem = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  icon: Schema.optionalKey(IconName),
  disabled: Schema.optionalKey(Schema.Boolean),
  /** Marks a destructive action, such as Delete, in the danger color. */
  danger: Schema.optionalKey(Schema.Boolean)
})
export type MenuItem = typeof MenuItem.Type

export const MenuProps = Schema.Struct({
  /** The trigger's text, or its accessible name with `iconOnly`. */
  label: Schema.String,
  items: Schema.Array(MenuItem),
  /** An icon before the label, or the whole trigger with `iconOnly`. */
  icon: Schema.optionalKey(IconName),
  /** Draws the trigger as an icon button. Needs `icon`. */
  iconOnly: Schema.optionalKey(Schema.Boolean),
  side: Schema.optionalKey(Side),
  align: Schema.optionalKey(Align)
})

export const MenuModel = Schema.Struct({ open: Schema.Boolean })

export const MenuMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String }
})

export const MenuEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

/**
 * A styled dropdown menu over the ui-kit Menu: a trigger button and a list
 * of actions. It owns whether it is open, and the parent hears `Picked`
 * with the item's `value`. Arrow keys, typeahead, Escape and a press
 * outside work as in the kit.
 */
export const Menu = Html.component({
  name: "Menu",
  props: MenuProps,
  model: MenuModel,
  message: MenuMessage,
  events: MenuEvents
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.set({ open: true }),
    RequestedClose: ($) => $.set({ open: false }),
    Picked: ($, { value }) => $.emit(MenuEvents.Picked({ value }))
  },
  view: (h, model) => {
    const { label, items, icon, iconOnly, side, align } = h.props
    const onlyIcon = iconOnly === true && icon !== undefined
    return KitMenu(h, {
      props: {
        open: model.open,
        items: items.map(({ value, label, disabled }) => ({ value, label, ...(disabled === undefined ? {} : { disabled }) })),
        side: side ?? "bottom",
        align: align ?? "start",
        sideOffset: 4
      },
      onEmit: {
        RequestedOpen: () => MenuMessage.RequestedOpen(),
        RequestedClose: () => MenuMessage.RequestedClose(),
        Picked: ({ value }) => MenuMessage.Picked({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: () => undefined
      },
      view: (menu) =>
        h.span.class("ds-menu").children(
          menu.trigger({
            element: h.button.class(onlyIcon ? "ds-shell-icon-button" : "ds-shell-button").attrs({
              type: "button",
              "aria-label": onlyIcon ? label : undefined
            })
          }).children(
            icon !== undefined && Icon(h, icon),
            !onlyIcon && label,
            !onlyIcon && Icon(h, "chevron-down", { class: "ds-menu-chevron" })
          ),
          menu.positioner(h.div.class("ds-menu-positioner")).children(
            menu.popup(h.div.class("ds-menu-popup")).children(
              items.map((item) =>
                menu.item({
                  element: h.div.class("ds-menu-item").attr("data-danger", item.danger === true ? "" : undefined),
                  value: item.value
                }).children(item.icon !== undefined && Icon(h, item.icon), item.label)
              )
            )
          )
        )
    })
  }
})
