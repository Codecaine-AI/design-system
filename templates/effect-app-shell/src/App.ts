import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AppShell, readShellPreferences, type NavSection, resolveNav } from "./_components/AppShell"

const sections: ReadonlyArray<NavSection> = [
  {
    id: "primary",
    label: "Primary",
    items: [
      { id: "overview", label: "Overview", href: "/", icon: "dashboard" },
      {
        id: "transactions",
        label: "Transactions",
        href: "/transactions",
        icon: "list",
        children: [
          { id: "review", label: "Review", href: "/transactions/review" },
          { id: "recurring", label: "Recurring", href: "/transactions/recurring" }
        ]
      },
      { id: "reports", label: "Reports", href: "/reports", icon: "chart" },
      { id: "accounts", label: "Accounts", href: "/accounts", icon: "wallet", dividerAfter: true },
      { id: "connections", label: "Connections", href: "/connections", icon: "link" }
    ]
  },
  {
    id: "tools",
    label: "Tools",
    showHeading: true,
    placement: "end",
    items: [
      { id: "automations", label: "Automations", href: "/automations", icon: "bot" },
      { id: "settings", label: "Settings", href: "/settings", icon: "settings" }
    ]
  }
]

export const AppProps = Schema.Struct({
  /** No router in this example: the entry module passes `location.pathname`. */
  pathname: Schema.String,
  initialCollapsed: Schema.Boolean,
  shortcut: Schema.String
})

export const AppModel = Schema.Struct({ detailsOpen: Schema.Boolean })

export const AppMessage = UiSchema.TaggedEnum({
  ClickedDetails: {},
  RequestedCloseInspectorShell: {}
})

/** Example wiring of the shell: the nav, a Details inspector and an account card. */
export const App = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage
}).make({
  init: () => ({ detailsOpen: false }),
  update: {
    ClickedDetails: ($) => $.evolve({ detailsOpen: (open) => !open }),
    RequestedCloseInspectorShell: ($) => $.evolve({ detailsOpen: false })
  },
  view: (h, model) =>
    AppShell(h, {
      props: {
        appName: "Ledger",
        storageKey: "ledger.sidebar",
        sections: resolveNav(sections, h.props.pathname),
        title: "Overview",
        initialCollapsed: h.props.initialCollapsed,
        shortcut: h.props.shortcut,
        showActions: true,
        showFooter: true,
        inspector: { title: "Details", open: model.detailsOpen }
      },
      onEmit: { RequestedCloseInspector: () => AppMessage.RequestedCloseInspectorShell() },
      slots: {
        actions: h.button.class("ds-shell-button").attrs({
          type: "button",
          "aria-expanded": model.detailsOpen ? "true" : "false",
          "aria-controls": "ds-inspector"
        }).on("click", AppMessage.ClickedDetails()).children("Details"),
        footer: [
          h.span.key("avatar").class("ds-avatar").attr("aria-hidden", "true").children("AL"),
          h.span.key("text").class("ds-sidebar-footer-text").children(
            h.span.class("ds-sidebar-footer-name").children("Ada Lovelace"),
            h.span.class("ds-sidebar-footer-meta").children("Personal account")
          )
        ],
        inspector: h.p("Details for the selected row go here."),
        main: h.p("Page content goes here.")
      }
    })
})

export function readAppProps() {
  return {
    pathname: globalThis.window?.location.pathname ?? "/",
    ...readShellPreferences("ledger.sidebar")
  }
}
