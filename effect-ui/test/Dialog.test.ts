import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story } from "@effect/ui/testing"
import { describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Dialog, DialogEvents, DialogMessage } from "../kit/Dialog.ts"
import { run } from "./run.ts"

const HostMessage = UiSchema.TaggedEnum({ ClickedRename: {}, RequestedCloseRename: {} })

/** A parent that owns `open`, as an app does. */
const Host = Html.component({
  name: "Host",
  model: Schema.Struct({ open: Schema.Boolean }),
  message: HostMessage
}).make({
  init: () => ({ open: false }),
  update: {
    ClickedRename: ($) => $.set({ open: true }),
    RequestedCloseRename: ($) => $.set({ open: false })
  },
  view: (h, model) =>
    h.div(
      h.button.attr("type", "button").on("click", HostMessage.ClickedRename()).children("Rename"),
      Dialog(h, {
        props: { open: model.open, title: "Rename page", description: "Pick a new name.", showFooter: true },
        onEmit: { RequestedClose: () => HostMessage.RequestedCloseRename() },
        slots: {
          body: h.input.attr("aria-label", "Name"),
          footer: h.button.attr("type", "button").children("Save")
        }
      })
    )
})

describe("Dialog story", () => {
  test("a close request goes to the parent, which owns open", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Dialog, { open: true, title: "Rename page" })
      s.send(DialogMessage.RequestedClose())
      s.emitted(DialogEvents.RequestedClose())
      expect(s.model).toBe(null)
    })))
})

describe("Dialog play", () => {
  const dialog = HtmlLocator.role("dialog", { name: "Rename page" })

  test("opens from the parent, shows its slots, and the close button closes it", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      yield* play.expect(dialog).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Rename" }))
      yield* play.expect(dialog).toExist()
      yield* play.expect(Locator.text("Pick a new name.")).toExist()
      yield* play.expect(HtmlLocator.label("Name")).toExist()
      yield* play.expect(HtmlLocator.role("button", { name: "Save" })).toExist()
      yield* play.click(HtmlLocator.role("button", { name: "Close" }))
      yield* play.expect(dialog).toBeAbsent()
    })))
})
