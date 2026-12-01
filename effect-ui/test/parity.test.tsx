/**
 * Each wrapper renders the same classed markup as its React counterpart in
 * test/react/references.tsx: the same tags, classes and roles, nested the
 * same way. Both sides are opened first, and only elements with a class
 * are compared, because the kit and Base UI each add their own unclassed
 * helpers (focus guards, modal layers, live regions). A popup layer
 * (positioner, backdrop, viewport) counts from the top, because Base UI
 * portals it to the body while the kit shows it as a popover in place.
 */
import { Toast as BaseToast } from "@base-ui/react/toast"
import { UiSchema } from "@effect/ui"
import { Html, HtmlServer } from "@effect/ui/html"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import type { TestHost } from "@effect/ui/testing"
import { afterEach, describe, expect, test } from "bun:test"
import { Effect, Schema } from "effect"
import { Copy, icons as lucideIcons } from "lucide-react"
import { act, type ReactNode } from "react"
import { createRoot } from "react-dom/client"
import { renderToStaticMarkup } from "react-dom/server"
import { iconNames } from "../icons.ts"
import { Combobox } from "../kit/Combobox.ts"
import { Dialog } from "../kit/Dialog.ts"
import { Icon } from "../kit/Icon.ts"
import { Menu } from "../kit/Menu.ts"
import { Toast, ToastProvider } from "../kit/Toast.ts"
import { Tooltip } from "../kit/Tooltip.ts"
import { ComboboxReference, DialogReference, MenuReference, ToastReference, TooltipReference } from "./react/references.tsx"
import { run } from "./run.ts"

interface Shape {
  readonly tag: string
  readonly attrs: Readonly<Record<string, string>>
  readonly children: ReadonlyArray<Shape>
}

/**
 * An element's classes, sorted. lucide-react also adds a class for each
 * deprecated alias of an icon (`lucide-trash-2` beside `lucide-trash`), so
 * an icon keeps only `lucide` and `lucide-<name>`, the two that `Icon` sets.
 */
const classesOf = (node: Shape): string | undefined => {
  const list = node.attrs.class?.split(/\s+/).filter(Boolean) ?? []
  const own = node.tag === "svg" && list[0] === "lucide" ? list.slice(0, 2) : list
  return own.length === 0 ? undefined : own.sort().join(".")
}

const LAYER = /(^| )(ds-[a-z]+-positioner|ds-dialog-backdrop|ds-dialog-viewport|ds-toast-viewport)( |$)/

/** The classed elements as indented lines, popup layers hoisted and sorted. */
const outline = (roots: ReadonlyArray<Shape>): string => {
  const trees: Array<Array<string>> = []
  const walk = (node: Shape, depth: number, into: Array<string>) => {
    const cls = classesOf(node)
    if (cls && LAYER.test(node.attrs.class!) && depth > 0) {
      const own: Array<string> = []
      trees.push(own)
      walk(node, 0, own)
      return
    }
    let next = depth
    if (cls) {
      const role = node.attrs.role === undefined ? "" : `[role=${node.attrs.role}]`
      into.push(`${"  ".repeat(depth)}${node.tag}.${cls}${role}`)
      next = depth + 1
    }
    for (const child of node.children) walk(child, next, into)
  }
  for (const root of roots) {
    const own: Array<string> = []
    trees.push(own)
    walk(root, 0, own)
  }
  return trees.filter((t) => t.length > 0).map((t) => t.join("\n")).sort().join("\n")
}

const fromTestHost = (node: TestHost.TestNode): Shape | undefined =>
  node._tag === "Element"
    ? { tag: node.tag, attrs: node.attrs, children: node.children.flatMap((c) => fromTestHost(c) ?? []) }
    : undefined

const fromDom = (el: Element): Shape => ({
  tag: el.tagName.toLowerCase(),
  attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
  children: [...el.children].map(fromDom)
})

/** Mounts a React tree in the happy-dom document, lets Base UI open its portals, and reads the body. */
const reactOutline = async (node: ReactNode, before?: () => void): Promise<string> => {
  const host = document.createElement("div")
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(node))
  if (before) await act(async () => before())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
  const shape = fromDom(document.body)
  await act(async () => root.unmount())
  return outline(shape.children)
}

/** Renders an Effect UI component, runs the steps that open it, and reads the tree. */
// The hosts differ in Model and Message, so the helper takes any component.
const effectOutline = (
  component: any,
  open: (play: HtmlPlay.HtmlPlay<unknown, unknown, unknown, never>) => Effect.Effect<void, unknown>
): Promise<string> => {
  let result = ""
  return run(Effect.gen(function*() {
    const play = yield* HtmlPlay.make(component, {} as never)
    yield* open(play)
    result = outline(play.root.container.children.flatMap((c) => fromTestHost(c) ?? []))
  })).then(() => result)
}

const pascal = (name: string) => name.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase())

afterEach(() => {
  document.body.innerHTML = ""
})

const Static = <V extends (h: Html.H<never>) => any>(name: string, view: V) =>
  Html.component({ name, model: Schema.Null, message: Schema.Never }).make({
    init: () => null,
    update: ($) => $.model,
    view
  })

describe("parity with the React counterparts", () => {
  test("Icon renders lucide-react's markup for every icon it ships", async () => {
    const IconHost = Html.component({ name: "IconHost", model: Schema.Null, message: Schema.Never }).make({
      init: () => null,
      update: ($) => $.model,
      view: (h) => h.div(iconNames.map((name) => Icon(h, name, { size: 16 })))
    })
    const { html } = await Effect.runPromise(HtmlServer.renderToHtml(IconHost, {}))
    const parse = (markup: string) => [...new DOMParser().parseFromString(markup, "text/html").body.querySelectorAll("svg")]
    const effect = parse(html)
    const react = parse(renderToStaticMarkup(<div>{iconNames.map((name) => {
      const Glyph = lucideIcons[pascal(name) as keyof typeof lucideIcons]
      return <Glyph key={name} size={16} />
    })}</div>))
    expect(effect.length).toBe(iconNames.length)
    const svg = (el: Element) => ({
      ...Object.fromEntries([...el.attributes].map((a) => [a.name, a.value])),
      class: el.getAttribute("class")!.split(" ").slice(0, 2).join(" "),
      shapes: [...el.children].map((c) => [c.tagName.toLowerCase(), Object.fromEntries([...c.attributes].map((a) => [a.name, a.value]))])
    })
    expect(effect.map(svg)).toEqual(react.map(svg))
  })

  test("Dialog", async () => {
    const HostMessage = UiSchema.TaggedEnum({ Opened: {} })
    const Host = Html.component({ name: "Host", model: Schema.Boolean, message: HostMessage }).make({
      init: () => false,
      update: { Opened: ($) => $.set(true) },
      view: (h, open) =>
        h.div(
          h.button.attr("type", "button").on("click", HostMessage.Opened()).children("Open"),
          Dialog(h, {
            props: { open, title: "Rename", description: "Pick a name.", showFooter: true },
            slots: { body: h.p.class("body-text").children("Body"), footer: h.button.class("save").children("Save") }
          })
        )
    })
    const effect = await effectOutline(Host, (play) => play.click(HtmlLocator.role("button", { name: "Open" })))
    const react = await reactOutline(
      <>
        <button type="button">Open</button>
        <DialogReference
          title="Rename"
          description="Pick a name."
          body={<p className="body-text">Body</p>}
          footer={<button className="save">Save</button>}
        />
      </>
    )
    expect(effect).toContain("div.ds-dialog-popup[role=dialog]")
    expect(effect).toBe(react)
  })

  test("Tooltip", async () => {
    const Host = Static("Host", (h) => Tooltip(h, { props: { label: "Copy link" }, slots: { trigger: Icon(h, "copy") } }))
    const effect = await effectOutline(Host, (play) => play.focus(HtmlLocator.role("button", { name: "Copy link" })))
    const react = await reactOutline(<TooltipReference label="Copy link"><Copy /></TooltipReference>)
    expect(effect).toContain("div.ds-tooltip-popup")
    expect(effect).toBe(react)
  })

  const items = [
    { value: "rename", label: "Rename", icon: "pencil" as const },
    { value: "duplicate", label: "Duplicate", disabled: true },
    { value: "delete", label: "Delete", icon: "trash" as const, danger: true }
  ]

  test("Menu, with a text trigger", async () => {
    const Host = Static("Host", (h) => Menu(h, { props: { label: "Actions", items } }))
    const effect = await effectOutline(Host, (play) => play.click(HtmlLocator.role("button", { name: "Actions" })))
    const react = await reactOutline(<MenuReference label="Actions" items={items} />)
    expect(effect).toContain("div.ds-menu-item[role=menuitem]")
    expect(effect).toBe(react)
  })

  test("Menu, with an icon trigger", async () => {
    const Host = Static("Host", (h) => Menu(h, { props: { label: "More", items, icon: "ellipsis", iconOnly: true } }))
    const effect = await effectOutline(Host, (play) => play.click(HtmlLocator.role("button", { name: "More" })))
    const react = await reactOutline(<MenuReference label="More" items={items} icon="ellipsis" iconOnly />)
    expect(effect).toBe(react)
  })

  test("Combobox", async () => {
    const options = [{ value: "chromium", label: "Chromium" }, { value: "firefox", label: "Firefox" }]
    const Host = Static("Host", (h) => Combobox(h, { props: { label: "Browser", options, value: "firefox" } }))
    const effect = await effectOutline(Host, (play) => play.click(HtmlLocator.role("button", { name: /./ })))
    const react = await reactOutline(<ComboboxReference label="Browser" options={options} value={options[1]!} />)
    expect(effect).toContain("div.ds-combobox-item")
    expect(effect).toBe(react)
  })

  test("Toast", async () => {
    const PostMessage = UiSchema.TaggedEnum({ Clicked: {} })
    const Post = Html.component({ name: "Post", model: Schema.Null, message: PostMessage }).make({
      init: () => null,
      update: {
        Clicked: ($) =>
          $.send(ToastProvider, {
            _tag: "RequestedAdd",
            toast: { id: "saved", title: "Saved", description: "Round 2 is stored.", type: "success" }
          })
      },
      view: (h) => h.button.attr("type", "button").on("click", PostMessage.Clicked()).children("Post")
    })
    const Host = Static("Host", (h) => Toast(h, { props: {}, view: (toast) => h.div(Post(h, {}), toast.viewport(h)) }))
    const effect = await effectOutline(Host, (play) => play.click(HtmlLocator.role("button", { name: "Post" })))
    const manager = BaseToast.createToastManager()
    const react = await reactOutline(
      <>
        <button type="button">Post</button>
        <ToastReference manager={manager} />
      </>,
      () => {
        manager.add({ id: "saved", title: "Saved", description: "Round 2 is stored.", type: "success" })
      }
    )
    expect(effect).toContain("div.ds-toast-content")
    expect(effect).toBe(react)
  })
})
