import { UiSchema, View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Dialog as KitDialog } from "@effect/ui-kit/Dialog"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"

export const DialogProps = Schema.Struct({
  /** The parent owns whether the dialog is open, and stores what `RequestedClose` asks for. */
  open: Schema.Boolean,
  /** The heading. It labels the dialog. */
  title: Schema.String,
  /** A line under the heading. It describes the dialog. */
  description: Schema.optionalKey(Schema.String),
  /** The accessible name of the close button. Defaults to `Close`. */
  closeLabel: Schema.optionalKey(Schema.String),
  /** Renders the `footer` slot under the body, right-aligned, for the dialog's buttons. */
  showFooter: Schema.optionalKey(Schema.Boolean)
})

export const DialogMessage = UiSchema.TaggedEnum({ RequestedClose: {} })

export const DialogEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

/**
 * A styled modal dialog over the ui-kit Dialog. The parent opens it by
 * setting `open`, and closes it when it hears `RequestedClose`: from the
 * close button, Escape or a press outside. Focus moves in on open and back
 * to what had it on close. Content goes in the `body` and `footer` slots.
 */
export const Dialog = Html.component({
  name: "Dialog",
  props: DialogProps,
  model: Schema.Null,
  message: DialogMessage,
  events: DialogEvents,
  slots: ["body", "footer"]
}).make({
  init: () => null,
  update: {
    RequestedClose: ($) => $.emit(DialogEvents.RequestedClose())
  },
  view: (h) => {
    const { open, title, description, closeLabel, showFooter } = h.props
    return KitDialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => DialogMessage.RequestedClose(),
        Settled: () => undefined
      },
      view: (dialog) =>
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("ds-dialog-backdrop")),
          dialog.viewport(h.div.class("ds-dialog-viewport")).children(
            dialog.popup(h.div.class("ds-dialog-popup")).children(
              h.div.class("ds-dialog-header").children(
                dialog.title(h.h2.class("ds-dialog-title")).children(title),
                dialog.close(h.button.class("ds-shell-icon-button").attrs({
                  type: "button",
                  "aria-label": closeLabel ?? "Close"
                })).children(Icon(h, "x"))
              ),
              description !== undefined &&
                dialog.description(h.p.class("ds-dialog-description")).children(description),
              h.div.class("ds-dialog-body").children(h.slots.body),
              showFooter === true && h.div.class("ds-dialog-footer").children(h.slots.footer)
            )
          )
        ) ?? View.text("")
    })
  }
})
