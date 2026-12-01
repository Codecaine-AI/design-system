import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Tooltip as KitTooltip, TooltipSide } from "@effect/ui-kit/Tooltip"
import { Schema } from "effect"

export const TooltipProps = Schema.Struct({
  /** The tooltip text, and the button's accessible name. */
  label: Schema.String,
  /** Where the tooltip shows. Defaults to `top`; it flips when there is no room. */
  side: Schema.optionalKey(TooltipSide),
  /** Sets `aria-pressed`, for a button that toggles a mode. */
  pressed: Schema.optionalKey(Schema.Boolean),
  disabled: Schema.optionalKey(Schema.Boolean)
})

export const TooltipModel = Schema.Struct({ open: Schema.Boolean })

export const TooltipMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  ClickedButton: {}
})

export const TooltipEvents = UiSchema.TaggedEnum({ Pressed: {} })

/**
 * An icon button with a tooltip, over the ui-kit Tooltip. The icon goes in
 * the `trigger` slot, and `label` is both the tooltip and the button's
 * accessible name. It owns whether the tooltip shows, and the parent hears
 * only `Pressed`.
 */
export const Tooltip = Html.component({
  name: "Tooltip",
  props: TooltipProps,
  model: TooltipModel,
  message: TooltipMessage,
  events: TooltipEvents,
  slots: ["trigger"]
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.set({ open: true }),
    RequestedClose: ($) => $.set({ open: false }),
    ClickedButton: ($) => $.emit(TooltipEvents.Pressed())
  },
  view: (h, model) => {
    const { label, side, pressed, disabled } = h.props
    return KitTooltip(h, {
      props: { open: model.open, side: side ?? "top", sideOffset: 6 },
      onEmit: {
        RequestedOpen: () => TooltipMessage.RequestedOpen(),
        RequestedClose: () => TooltipMessage.RequestedClose()
      },
      view: (tooltip) =>
        h.span.class("ds-tooltip").children(
          tooltip.trigger(h.button.class("ds-shell-icon-button").attrs({
            type: "button",
            "aria-label": label,
            "aria-pressed": pressed === undefined ? undefined : pressed ? "true" : "false",
            disabled: disabled === true ? "" : undefined
          })).on("click", TooltipMessage.ClickedButton()).children(h.slots.trigger),
          tooltip.positioner(h.div.class("ds-tooltip-positioner")).children(
            tooltip.popup(h.div.class("ds-tooltip-popup")).children(label)
          )
        )
    })
  }
})
