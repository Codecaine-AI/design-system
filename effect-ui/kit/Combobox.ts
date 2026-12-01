import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Combobox as KitCombobox } from "@effect/ui-kit/Combobox"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"

export const ComboboxOption = Schema.Struct({
  value: Schema.String,
  /** The text shown, matched while typing, and put in the input when picked. */
  label: Schema.String,
  disabled: Schema.optionalKey(Schema.Boolean)
})
export type ComboboxOption = typeof ComboboxOption.Type

export const ComboboxProps = Schema.Struct({
  /** The field label above the input. It names the input and the list. */
  label: Schema.String,
  options: Schema.Array(ComboboxOption),
  /** The parent owns the picked value, and stores what `Picked` asks for. */
  value: Schema.NullOr(Schema.String),
  placeholder: Schema.optionalKey(Schema.String),
  /** Shown while the typed text matches no option. Defaults to `No matches`. */
  emptyText: Schema.optionalKey(Schema.String),
  /** The form field name, for a native form submit. */
  name: Schema.optionalKey(Schema.String),
  disabled: Schema.optionalKey(Schema.Boolean)
})

export const ComboboxModel = Schema.Struct({ open: Schema.Boolean, inputValue: Schema.String })

export const ComboboxMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.NullOr(Schema.String) },
  RequestedInputValue: { inputValue: Schema.String }
})

export const ComboboxEvents = UiSchema.TaggedEnum({ Picked: { value: Schema.NullOr(Schema.String) } })

const labelOf = (options: ReadonlyArray<ComboboxOption>, value: string | null) =>
  options.find((option) => option.value === value)?.label ?? ""

/**
 * A styled filtering select over the ui-kit Combobox: a labelled input that
 * filters `options` as the user types. The parent owns `value` and hears
 * `Picked`. The combobox owns the open state and the typed text.
 */
export const Combobox = Html.component({
  name: "Combobox",
  props: ComboboxProps,
  model: ComboboxModel,
  message: ComboboxMessage,
  events: ComboboxEvents
}).make({
  init: ($) => ({ open: false, inputValue: labelOf($.props.options, $.props.value) }),
  update: {
    RequestedOpen: ($) => $.evolve({ open: true }),
    RequestedClose: ($) => $.evolve({ open: false }),
    Picked: ($, { value }) => $.emit(ComboboxEvents.Picked({ value })),
    RequestedInputValue: ($, { inputValue }) => $.evolve({ inputValue })
  },
  view: (h, model) => {
    const { label, options, value, placeholder, emptyText, name, disabled } = h.props
    return KitCombobox(h, {
      props: {
        open: model.open,
        inputValue: model.inputValue,
        items: options,
        value,
        sideOffset: 4,
        ...(placeholder === undefined ? {} : { placeholder }),
        ...(name === undefined ? {} : { name }),
        ...(disabled === undefined ? {} : { disabled })
      },
      onEmit: {
        RequestedOpen: () => ComboboxMessage.RequestedOpen(),
        RequestedClose: () => ComboboxMessage.RequestedClose(),
        Picked: ({ value }) => ComboboxMessage.Picked({ value: typeof value === "string" ? value : null }),
        RequestedInputValue: ({ inputValue }) => ComboboxMessage.RequestedInputValue({ inputValue }),
        Highlighted: () => undefined,
        Settled: () => undefined
      },
      view: (combobox) =>
        h.div.class("ds-combobox").children(
          combobox.label(h.div.class("ds-combobox-label")).children(label),
          combobox.inputGroup(h.div.class("ds-combobox-input-group")).children(
            combobox.input(h.input.class("ds-combobox-input")),
            combobox.trigger(h.button.class("ds-combobox-trigger").attr("type", "button")).children(
              combobox.icon(h.span.class("ds-combobox-icon")).children(Icon(h, "chevrons-up-down"))
            )
          ),
          combobox.positioner(h.div.class("ds-combobox-positioner")).children(
            combobox.popup(h.div.class("ds-combobox-popup")).children(
              combobox.empty(h.div.class("ds-combobox-empty")).children(emptyText ?? "No matches"),
              combobox.list(h.div.class("ds-combobox-list")).children(
                combobox.items.map((option) =>
                  combobox.item({ element: h.div.class("ds-combobox-item"), value: option.value }).children(
                    h.span.class("ds-combobox-item-label").children(option.label),
                    combobox.itemIndicator({ element: h.span.class("ds-combobox-item-indicator"), value: option.value })
                      ?.children(Icon(h, "check"))
                  )
                )
              )
            )
          )
        )
    })
  }
})
