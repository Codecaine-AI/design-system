import { Command, Component, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Inspector } from "./Inspector.ts"
import { NavSection } from "./nav.ts"
import { isToggleShortcut } from "./shortcut.ts"
import { Sidebar } from "./Sidebar.ts"
import { Topbar } from "./Topbar.ts"

export { initialCollapsed, isToggleShortcut, NARROW_VIEWPORT_QUERY, shortcutLabel } from "./shortcut.ts"
export { NavItemConfig, NavSection, resolveNav } from "./nav.ts"

/** Content measure of `.ds-main`. Omit it for the default (`wide`). */
export const Lane = Schema.Literals(["text", "code", "wide", "full"])
export type Lane = typeof Lane.Type

export const AppShellProps = Schema.Struct({
  appName: Schema.String,
  /** Nav config, usually passed through `resolveNav(sections, pathname)`. */
  sections: Schema.Array(NavSection),
  /** Page title: the topbar `h1`. */
  title: Schema.String,
  lane: Schema.optionalKey(Lane),
  /** localStorage key for the sidebar state. Use `<app>.sidebar`. Defaults to `ds.sidebar`. */
  storageKey: Schema.optionalKey(Schema.String),
  /** Seed of the sidebar state. The entry module reads it with `initialCollapsed`. */
  initialCollapsed: Schema.Boolean,
  /** Toggle shortcut text: `shortcutLabel(navigator.userAgent)`. */
  shortcut: Schema.String,
  /** Renders the `actions` slot in the topbar, right-aligned. */
  showActions: Schema.optionalKey(Schema.Boolean),
  /** Renders the `footer` slot at the bottom of the sidebar. */
  showFooter: Schema.optionalKey(Schema.Boolean),
  /** Optional right-hand panel, with the `inspector` slot as its body. Stays mounted while closed so it can slide out. */
  inspector: Schema.optionalKey(Schema.Struct({ title: Schema.String, open: Schema.Boolean }))
})

export const AppShellModel = Schema.Struct({ collapsed: Schema.Boolean })

export const AppShellMessage = UiSchema.TaggedEnum({
  ToggledSidebar: { collapsed: Schema.Boolean },
  PressedToggleShortcut: { repeat: Schema.Boolean },
  RequestedCloseInspector: {}
})

export const AppShellEvents = UiSchema.TaggedEnum({ RequestedCloseInspector: {} })

/**
 * Stores an explicit sidebar choice. Only explicit choices are stored, so the
 * viewport default stays live. Blocked or full storage keeps the choice until
 * the page reloads.
 */
export class StoreSidebarState extends Command.Service<StoreSidebarState>()(
  "app-shell/StoreSidebarState",
  {
    args: { storageKey: Schema.String, state: Schema.Literals(["collapsed", "expanded"]) }
  }
) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ storageKey, state }) =>
      Effect.sync(() => {
        try {
          globalThis.localStorage?.setItem(storageKey, state)
        } catch {
          // Blocked (privacy settings, sandboxed iframe) or full.
        }
      })
    )
  )
}

const AppShellDef = Html.component({
  name: "AppShell",
  props: AppShellProps,
  model: AppShellModel,
  message: AppShellMessage,
  events: AppShellEvents,
  slots: ["actions", "footer", "inspector", "main"]
})

const storeChoice = (storageKey: string | undefined, collapsed: boolean) =>
  StoreSidebarState.make({
    storageKey: storageKey ?? "ds.sidebar",
    state: collapsed ? "collapsed" : "expanded"
  })

/** The shell without its Layers, for a test that provides its own. */
export const AppShellNoDeps = AppShellDef.make({
  init: ({ props }) => ({ collapsed: props.initialCollapsed }),
  update: {
    ToggledSidebar: ($, { collapsed }) =>
      $.evolve({ collapsed }).run(storeChoice($.props.storageKey, collapsed)),
    PressedToggleShortcut: ($, { repeat }) =>
      repeat
        ? $.model
        : $.evolve({ collapsed: !$.model.collapsed })
          .run(storeChoice($.props.storageKey, !$.model.collapsed)),
    RequestedCloseInspector: ($) => $.emit(AppShellEvents.RequestedCloseInspector())
  },
  // Mod+\ toggles from anywhere in the app. A key another handler already
  // took is skipped; a held key's repeats are cancelled but do not toggle.
  subscriptions: () => [
    HtmlSubscription.onDocument(
      "keydown",
      (key) =>
        !key.defaultPrevented && isToggleShortcut(key)
          ? AppShellMessage.PressedToggleShortcut({ repeat: key.repeat })
          : undefined,
      { preventDefault: true }
    )
  ],
  view: (h, model) => {
    const { appName, sections, title, lane, shortcut, inspector } = h.props
    return h.div.class("ds-shell").attrs({
      "data-sidebar": model.collapsed ? "collapsed" : "expanded",
      "data-inspector": inspector?.open ? "open" : "closed"
    }).children(
      h.a.class("ds-skip-link").attr("href", "#ds-main").children("Skip to content"),
      Sidebar(h, {
        props: {
          id: "ds-sidebar",
          appName,
          sections,
          collapsed: model.collapsed,
          shortcut,
          showFooter: h.props.showFooter === true
        },
        onEmit: { Toggled: ({ collapsed }) => AppShellMessage.ToggledSidebar({ collapsed }) },
        slots: { footer: h.slots.footer }
      }),
      h.div.class("ds-workspace").children(
        Topbar(h, {
          props: { title, showActions: h.props.showActions === true },
          slots: { actions: h.slots.actions }
        }),
        h.main.class("ds-main").attrs({ id: "ds-main", tabindex: "-1", "data-lane": lane })
          .children(h.slots.main)
      ),
      inspector !== undefined &&
        Inspector(h, {
          props: { id: "ds-inspector", title: inspector.title, open: inspector.open },
          onEmit: { RequestedClose: () => AppShellMessage.RequestedCloseInspector() },
          slots: { body: h.slots.inspector }
        })
    )
  }
})

/**
 * The default app shell: sidebar, topbar, main lane and an optional
 * inspector, on the `ds-` classes of css/layout.css.
 */
export const AppShell = AppShellNoDeps.pipe(Component.provide(StoreSidebarState.layer))
