import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Icon } from "../kit/Icon.ts"
import { Tooltip, TooltipEvents, TooltipMessage } from "../kit/Tooltip.ts"
import { run } from "./run.ts"

const HostMessage = UiSchema.TaggedEnum({ PressedCopy: {} })

const Host = Html.component({
  name: "Host",
  model: Schema.Struct({ copies: Schema.Number }),
  message: HostMessage
}).make({
  init: () => ({ copies: 0 }),
  update: { PressedCopy: ($) => $.evolve({ copies: (n) => n + 1 }) },
  view: (h, model) =>
    h.div(
      Tooltip(h, {
        props: { label: "Copy link", pressed: false },
        onEmit: { Pressed: () => HostMessage.PressedCopy() },
        slots: { trigger: Icon(h, "copy") }
      }),
      h.output.children(`Copied ${model.copies}`)
    )
})

describe("Tooltip story", () => {
  test("owns whether the tooltip shows", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Tooltip, { label: "Copy link" })
      expect(s.model.open).toBe(false)
      s.send(TooltipMessage.RequestedOpen())
      expect(s.model.open).toBe(true)
      s.send(TooltipMessage.RequestedClose())
      expect(s.model.open).toBe(false)
      s.send(TooltipMessage.ClickedButton())
      s.emitted(TooltipEvents.Pressed())
    })))
})

describe("Tooltip play", () => {
  test("focus shows the label, and a click reaches the parent and closes it", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      const button = HtmlLocator.role("button", { name: "Copy link" })
      yield* play.expect(button).toHaveAttributes({ class: "ds-shell-icon-button", "aria-pressed": "false" })
      yield* play.focus(button)
      yield* play.expect(Locator.className("ds-tooltip-popup")).toHaveText("Copy link")
      // The click reaches the parent, and the kit still closes the tooltip on activation.
      yield* play.click(button)
      yield* play.expect(Locator.text("Copied 1")).toExist()
      yield* play.expect(Locator.className("ds-tooltip-positioner")).toHaveAttribute("data-closed", "")
    })))
})
