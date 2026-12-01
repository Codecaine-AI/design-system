import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { describe, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Toast, ToastProvider } from "../kit/Toast.ts"
import { run } from "./run.ts"

const SaveMessage = UiSchema.TaggedEnum({ ClickedSave: {} })

/** A component inside the Toast closure, so it can send to the provider. */
const SaveButton = Html.component({ name: "SaveButton", model: Schema.Null, message: SaveMessage }).make({
  init: () => null,
  update: {
    ClickedSave: ($) =>
      $.send(ToastProvider, {
        _tag: "RequestedAdd",
        toast: { id: "saved", title: "Saved", description: "Round 2 is stored.", type: "success", timeout: 0 }
      })
  },
  view: (h) => h.button.attr("type", "button").on("click", SaveMessage.ClickedSave()).children("Save")
})

const HostMessage = UiSchema.TaggedEnum({ Dismissed: { id: Schema.String } })

const Host = Html.component({
  name: "Host",
  model: Schema.Struct({ dismissed: Schema.Array(Schema.String) }),
  message: HostMessage
}).make({
  init: () => ({ dismissed: [] }),
  update: { Dismissed: ($, { id }) => $.evolve({ dismissed: (ids) => [...ids, id] }) },
  view: (h, model) =>
    Toast(h, {
      props: {},
      onEmit: { Dismissed: ({ id }) => HostMessage.Dismissed({ id }) },
      view: (toast) =>
        h.div(
          SaveButton(h, {}),
          h.output.children(`Dismissed ${model.dismissed.join(",") || "none"}`),
          toast.viewport(h)
        )
    })
})

describe("Toast play", () => {
  const toast = Locator.className("ds-toast")

  test("a component inside posts a toast, and its close button dismisses it", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Host, {})
      yield* play.expect(Locator.className("ds-toast-viewport")).toExist()
      yield* play.expect(toast).toBeAbsent()
      yield* play.click(HtmlLocator.role("button", { name: "Save" }))
      yield* play.expect(toast).toHaveAttribute("data-type", "success")
      yield* play.expect(Locator.className("ds-toast-title")).toHaveText("Saved")
      yield* play.expect(Locator.className("ds-toast-description")).toHaveText("Round 2 is stored.")
      yield* play.click(HtmlLocator.role("button", { name: "Dismiss" }))
      yield* play.expect(Locator.text("Dismissed saved")).toExist()
    })))
})
