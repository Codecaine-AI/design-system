import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { ToastProvider } from "@effect/ui-kit/Toast"
import { Schema } from "effect"
import { Icon } from "./Icon.ts"

export { ToastData, ToastProvider } from "@effect/ui-kit/Toast"

export const ToastProps = Schema.Struct({
  /** Milliseconds before a toast closes on its own. Defaults to 5000. `0` keeps toasts until closed. */
  timeout: Schema.optionalKey(Schema.Number),
  /** How many toasts show at once. Defaults to 3. */
  limit: Schema.optionalKey(Schema.Number),
  /** The accessible name of each toast's close button. Defaults to `Dismiss`. */
  closeLabel: Schema.optionalKey(Schema.String)
})

export const ToastMessage = UiSchema.TaggedEnum({ Dismissed: { id: Schema.String } })

export const ToastEvents = UiSchema.TaggedEnum({ Dismissed: { id: Schema.String } })

/**
 * A styled toast stack over the ui-kit ToastProvider. Place it around the
 * part of the app that posts toasts, and draw the stack with
 * `toast.viewport(h)` inside its closure:
 *
 * ```ts
 * Toast(h, { props: {}, view: (toast) => h.div(Editor(h, {}), toast.viewport(h)) })
 * ```
 *
 * A component inside the closure posts with
 * `$.send(ToastProvider, { _tag: "RequestedAdd", toast: { id, title, type } })`,
 * where `type` is `success`, `error`, `warning`, `info` or `loading`. It
 * updates and closes a toast by its `id` with `RequestedUpdate` and
 * `RequestedClose`. The parent hears `Dismissed` when the user closes one.
 */
export const Toast = Html.component({
  name: "Toast",
  props: ToastProps,
  model: Schema.Null,
  message: ToastMessage,
  events: ToastEvents
}).make({
  init: () => null,
  update: {
    Dismissed: ($, { id }) => $.emit(ToastEvents.Dismissed({ id }))
  },
  parts: (p) =>
    p.child(ToastProvider, {
      props: {
        ...(p.props.timeout === undefined ? {} : { timeout: p.props.timeout }),
        ...(p.props.limit === undefined ? {} : { limit: p.props.limit })
      },
      onEmit: { Dismissed: ({ id }) => ToastMessage.Dismissed({ id }) },
      parts: (provider) => ({
        /** The whole styled stack: one `.ds-toast` per toast, newest first. */
        viewport: <M>(h: Html.H<M>) =>
          provider.viewport(h.div.class("ds-toast-viewport")).children(
            provider.toasts.map((toast) =>
              provider.root({ element: h.div.class("ds-toast"), toast }).children(
                provider.content({ element: h.div.class("ds-toast-content"), toast }).children(
                  toast.title !== undefined &&
                    provider.title({ element: h.h2.class("ds-toast-title"), toast }).children(toast.title),
                  toast.description !== undefined &&
                    provider.description({ element: h.p.class("ds-toast-description"), toast }).children(
                      toast.description
                    )
                ),
                provider.close({
                  element: h.button.class("ds-shell-icon-button").attrs({
                    type: "button",
                    "aria-label": p.props.closeLabel ?? "Dismiss"
                  }),
                  toast
                }).children(Icon(h, "x"))
              )
            )
          )
      })
    })
})
