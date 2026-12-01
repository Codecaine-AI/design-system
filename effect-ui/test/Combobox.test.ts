import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Combobox, ComboboxEvents, ComboboxMessage } from "../kit/Combobox.ts"
import { run } from "./run.ts"

const options = [
  { value: "chromium", label: "Chromium" },
  { value: "firefox", label: "Firefox" },
  { value: "webkit", label: "WebKit" }
]

const HostMessage = UiSchema.TaggedEnum({ Picked: { value: Schema.NullOr(Schema.String) } })

const Host = Html.component({
  name: "Host",
  model: Schema.Struct({ browser: Schema.NullOr(Schema.String) }),
  message: HostMessage
}).make({
  init: () => ({ browser: "chromium" }),
  update: { Picked: ($, { value }) => $.set({ browser: value }) },
  view: (h, model) =>
    h.div(
      Combobox(h, {
        props: { label: "Browser", options, value: model.browser, placeholder: "Pick a browser" },
        onEmit: { Picked: ({ value }) => HostMessage.Picked({ value }) }
      }),
      h.output.children(`Browser ${model.browser ?? "none"}`)
    )
})

describe("Combobox story", () => {
  test("starts with the picked option's label as its text", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Combobox, { label: "Browser", options, value: "firefox" })
      expect(s.model).toEqual({ open: false, inputValue: "Firefox" })
      s.send(ComboboxMessage.RequestedInputValue({ inputValue: "web" }))
      expect(s.model.inputValue).toBe("web")
      s.send(ComboboxMessage.Picked({ value: "webkit" }))
      s.emitted(ComboboxEvents.Picked({ value: "webkit" }))
    })))
})

describe("Combobox play", () => {
  const input = HtmlLocator.role("combobox", { name: "Browser" })

  test("typing filters the options, and a pick reaches the parent", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      yield* play.expect(input).toHaveAttribute("value", "Chromium")
      yield* play.type(input, "fire")
      yield* play.expect(HtmlLocator.role("option")).toHaveCount(1)
      yield* play.click(HtmlLocator.role("option", { name: "Firefox" }))
      yield* play.expect(Locator.text("Browser firefox")).toExist()
      yield* play.expect(input).toHaveAttribute("value", "Firefox")
    })))

  test("text that matches nothing shows the empty message", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      yield* play.type(input, "zzz")
      yield* play.expect(HtmlLocator.role("option")).toBeAbsent()
      yield* play.expect(Locator.text("No matches")).toExist()
    })))
})
