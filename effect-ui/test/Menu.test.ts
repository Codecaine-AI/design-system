import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Menu, MenuEvents, MenuMessage } from "../kit/Menu.ts"
import { run } from "./run.ts"

const items = [
  { value: "rename", label: "Rename", icon: "pencil" as const },
  { value: "duplicate", label: "Duplicate", icon: "copy" as const, disabled: true },
  { value: "delete", label: "Delete", icon: "trash" as const, danger: true }
]

const HostMessage = UiSchema.TaggedEnum({ Picked: { value: Schema.String } })

const Host = Html.component({
  name: "Host",
  model: Schema.Struct({ last: Schema.String }),
  message: HostMessage
}).make({
  init: () => ({ last: "none" }),
  update: { Picked: ($, { value }) => $.set({ last: value }) },
  view: (h, model) =>
    h.div(
      Menu(h, {
        props: { label: "Page actions", items, icon: "ellipsis", iconOnly: true },
        onEmit: { Picked: ({ value }) => HostMessage.Picked({ value }) }
      }),
      h.output.children(`Picked ${model.last}`)
    )
})

describe("Menu story", () => {
  test("owns open, and a pick goes to the parent", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Menu, { label: "Actions", items })
      s.send(MenuMessage.RequestedOpen())
      expect(s.model.open).toBe(true)
      s.send(MenuMessage.Picked({ value: "rename" }))
      s.emitted(MenuEvents.Picked({ value: "rename" }))
      s.send(MenuMessage.RequestedClose())
      expect(s.model.open).toBe(false)
    })))
})

describe("Menu play", () => {
  const trigger = HtmlLocator.role("button", { name: "Page actions" })

  test("the trigger opens the list, and picking an item tells the parent", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      yield* play.expect(trigger).toHaveAttribute("aria-expanded", "false")
      yield* play.click(trigger)
      yield* play.expect(trigger).toHaveAttribute("aria-expanded", "true")
      yield* play.expect(HtmlLocator.role("menuitem")).toHaveCount(3)
      yield* play.expect(HtmlLocator.role("menuitem", { name: "Delete" })).toHaveAttribute("data-danger", "")
      yield* play.expect(HtmlLocator.role("menuitem", { name: "Duplicate" })).toHaveAttribute("aria-disabled", "true")
      yield* play.click(HtmlLocator.role("menuitem", { name: "Rename" }))
      yield* play.expect(Locator.text("Picked rename")).toExist()
      yield* play.expect(trigger).toHaveAttribute("aria-expanded", "false")
    })))
})
