import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"
import { StrokeSvg } from "../Icon.ts"

export const InspectorProps = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  /** Mirrors `data-inspector` on the shell. Drives focus in and out. */
  open: Schema.Boolean
})

export const InspectorMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
  PressedEscape: {}
})

export const InspectorEvents = UiSchema.TaggedEnum({ RequestedClose: {} })

/**
 * Moves focus into the panel when it opens and back to the opener when it
 * closes. A panel that mounts open (a deep link) leaves focus where it is.
 * Focus belongs to the DOM, so it is a mount, not Model state.
 */
export const MoveInspectorFocus = Mount.make(
  "MoveInspectorFocus",
  { args: { open: Schema.Boolean } },
  (panel: HTMLElement, { open }, changes) =>
    Effect.suspend(() => {
      let wasOpen = open
      let opener: HTMLElement | null = null
      return Stream.runForEach(changes, ({ open }) =>
        Effect.sync(() => {
          if (open === wasOpen) return
          wasOpen = open
          const doc = panel.ownerDocument
          if (open) {
            opener = doc.activeElement instanceof HTMLElement ? doc.activeElement : null
            panel.querySelector<HTMLElement>(".ds-inspector-header button")?.focus({
              preventScroll: true
            })
            return
          }
          const focused = doc.activeElement
          if (!focused || focused === doc.body || panel.contains(focused)) {
            opener?.focus({ preventScroll: true })
          }
          opener = null
        }))
    }).pipe(Effect.as(Component.noop))
)

/**
 * The optional right-hand panel. It stays mounted while closed so it can
 * slide out. Escape or the close button asks the parent to close it.
 */
export const Inspector = Html.component({
  name: "Inspector",
  props: InspectorProps,
  model: Schema.Null,
  message: InspectorMessage,
  events: InspectorEvents,
  slots: ["body"]
}).make({
  init: () => null,
  update: {
    ClickedClose: ($) => $.emit(InspectorEvents.RequestedClose()),
    PressedEscape: ($) => $.emit(InspectorEvents.RequestedClose())
  },
  view: (h) => {
    const { id, title, open } = h.props
    return h.aside.class("ds-inspector").attrs({ id, "aria-label": title })
      .on("keydown", ({ key }) => key === "Escape" ? InspectorMessage.PressedEscape() : undefined)
      .onMount(MoveInspectorFocus({ open }))
      .children(
        h.div.class("ds-inspector-header").children(
          h.h2.class("ds-inspector-title").children(title),
          h.button.class("ds-shell-icon-button").attrs({
            type: "button",
            "aria-label": `Close ${title}`
          }).on("click", InspectorMessage.ClickedClose()).children(
            StrokeSvg(h).children(h.path.attr("d", "M6 6l12 12M18 6 6 18"))
          )
        ),
        h.div.class("ds-inspector-body").children(h.slots.body)
      )
  }
})
