import { Component } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { App } from "../../App.ts"
import { AppShell, AppShellEvents, AppShellMessage, StoreSidebarState } from "./AppShell.ts"

const props = {
  appName: "Ledger",
  sections: [],
  title: "Overview",
  storageKey: "ledger.sidebar",
  initialCollapsed: false,
  shortcut: "Ctrl+\\"
}

const run = (effect: Effect.Effect<unknown, unknown, any>) =>
  Effect.runPromise(
    effect.pipe(Effect.scoped, Effect.provide(TestHost.layer())) as Effect.Effect<unknown, unknown>
  )

describe("AppShell story", () => {
  test("starts from the seed and stores each explicit choice under its key", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AppShell, props)
      expect(s.model.collapsed).toBe(false)
      s.send(AppShellMessage.ToggledSidebar({ collapsed: true })).expectExact(StoreSidebarState)
      expect(s.model.collapsed).toBe(true)
      expect(s.pending[0]?.command.args).toEqual({ storageKey: "ledger.sidebar", state: "collapsed" })
      s.resolve(StoreSidebarState, Component.noop)
    })))

  test("the shortcut toggles once per press and ignores a held key's repeats", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AppShell, { ...props, initialCollapsed: true })
      s.send(AppShellMessage.PressedToggleShortcut({ repeat: true }))
      expect(s.model.collapsed).toBe(true)
      expect(s.pending.length).toBe(0)
      s.send(AppShellMessage.PressedToggleShortcut({ repeat: false })).expectExact(StoreSidebarState)
      expect(s.model.collapsed).toBe(false)
      expect(s.pending[0]?.command.args).toEqual({ storageKey: "ledger.sidebar", state: "expanded" })
      s.resolve(StoreSidebarState, Component.noop)
    })))

  test("an inspector close request goes to the parent, which owns open", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AppShell, props)
      s.send(AppShellMessage.RequestedCloseInspector())
      s.emitted(AppShellEvents.RequestedCloseInspector())
    })))
})

describe("App play", () => {
  const shell = Locator.className("ds-shell")

  test("renders the layout.css contract and marks the current page", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(App, { pathname: "/transactions/review", initialCollapsed: false, shortcut: "Ctrl+\\" })
      yield* play.expect(shell).toHaveAttributes({ "data-sidebar": "expanded", "data-inspector": "closed" })
      yield* play.expect(HtmlLocator.role("link", { name: "Skip to content" })).toHaveAttribute("href", "#ds-main")
      yield* play.expect(HtmlLocator.role("link", { name: "Review" })).toHaveAttribute("aria-current", "page")
      yield* play.expect(HtmlLocator.role("link", { name: "Transactions" })).toHaveAttribute("data-active", "true")
      yield* play.expect(HtmlLocator.role("group", { name: "Transactions" })).toExist()
    })))

  test("Details opens the inspector, and its close button closes it", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(App, { pathname: "/", initialCollapsed: false, shortcut: "Ctrl+\\" })
      yield* play.click(HtmlLocator.role("button", { name: "Details" }))
      yield* play.expect(shell).toHaveAttribute("data-inspector", "open")
      yield* play.click(HtmlLocator.role("button", { name: "Close Details" }))
      yield* play.expect(shell).toHaveAttribute("data-inspector", "closed")
    })))

  test("the sidebar toggle collapses the shell to the icon rail", () =>
    run(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(App, { pathname: "/", initialCollapsed: false, shortcut: "Ctrl+\\" })
      yield* play.click(HtmlLocator.role("button", { name: "Toggle sidebar" }))
      yield* play.expect(shell).toHaveAttribute("data-sidebar", "collapsed")
      yield* play.expect(HtmlLocator.role("link", { name: "Overview" })).toHaveAttribute("title", "Overview")
    })))
})
