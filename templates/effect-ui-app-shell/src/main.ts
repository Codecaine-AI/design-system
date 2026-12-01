// Load order: fonts, tokens, layout. An app imports the same three files
// from @codecaine-ai/design-system; vite.config.ts maps them to this repo.
import "@codecaine-ai/design-system/fonts.css"
import "@codecaine-ai/design-system/tokens.css"
import "@codecaine-ai/design-system/layout.css"

import { BrowserHost } from "@effect/ui/html"
import { Effect, Layer } from "effect"
import { App } from "./App.ts"
import { initialCollapsed, NARROW_VIEWPORT_QUERY, shortcutLabel } from "./components/AppShell/AppShell.ts"

// The machine's one DevTools server (`effect-ui-devtools --dispatch` on port
// 4774) holds the session of every app in dev. Agents read and drive it
// through the `effect-ui` MCP entry at `<server>/mcp`. EFFECT_UI_DEVTOOLS_SERVER
// points the app at another server, such as a port worker's session proxy.
// The import sits behind the dev flag, so a production build holds no
// DevTools client.
const DevToolsLive = import.meta.env.DEV
  ? (await import("@effect/ui-devtools")).DevTools.layer({
    server: import.meta.env.EFFECT_UI_DEVTOOLS_SERVER ?? "http://127.0.0.1:4774"
  })
  : Layer.empty

const readStored = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null // Storage is blocked (privacy settings, sandboxed iframe).
  }
}

// The browser is read here, at the boundary, before the first paint. The
// shell gets plain props, so its init stays pure and no width transition
// plays on load.
const props = {
  pathname: window.location.pathname,
  initialCollapsed: initialCollapsed({
    stored: readStored("ledger.sidebar"),
    narrow: window.matchMedia(NARROW_VIEWPORT_QUERY).matches
  }),
  shortcut: shortcutLabel(navigator.userAgent)
}

const Main = BrowserHost.mount(App, props, document.getElementById("root")!).pipe(
  Layer.provide(DevToolsLive)
)

Layer.launch(Main).pipe(Effect.runFork)
