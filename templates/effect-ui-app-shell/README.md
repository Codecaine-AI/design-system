# Effect UI app shell template

The Effect UI version of the default app shell ([docs/30-guide/20-layout](../../docs/30-guide/20-layout)). It renders the same markup as [templates/react-app-shell](../react-app-shell) on the same `ds-` classes of `css/layout.css`, so both stacks share the tokens and look the same. Start a new Effect UI app from it.

It runs on `@effect/ui` 0.0.0-9a74c82 and `effect` 4.1.6, and it has DevTools on in dev.

## Tree

Each Component is one `.ts` file named after it, as in the Effect UI guide's "Organizing an app".

```text
src/
  main.ts                         entry: CSS, DevTools.layer in dev, BrowserHost.mount
  App.ts                          App: example wiring, the nav config and a Details inspector
  components/
    Icon.ts                       Icon(h, name) and StrokeSvg(h): example icon set, swap in your own
    AppShell/
      AppShell.ts                 AppShell, Lane, StoreSidebarState; re-exports nav and shortcut
      Sidebar.ts                  app name, toggle, nav sections, footer slot
      SidebarToggle.ts            collapse button; gets the shortcut label as a prop
      NavItem.ts                  top-level row
      SubNav.ts                   nested rows, a third level and deeper
      Topbar.ts                   h1 and the actions slot
      Inspector.ts                optional right-hand panel and its MoveInspectorFocus mount
      nav.ts                      NavSection and NavItemConfig Schemas, resolveNav
      shortcut.ts                 isToggleShortcut, shortcutLabel, initialCollapsed
      *.test.ts                   Story and Play tests, and the pure helpers
```

The 9 shell Components of the React template map one to one:

| React | Effect UI | Kind |
| --- | --- | --- |
| `App` | `App` | Component: owns `detailsOpen` |
| `AppShell` | `AppShell` | Component: owns `collapsed`, stores it, listens for Mod+\ |
| `Sidebar` | `Sidebar` | Component, with a `footer` slot |
| `SidebarToggle` | `SidebarToggle` | Component, emits `Toggled({ collapsed })` |
| `NavItem` | `NavItem` | Component, one per row, keyed by item id |
| `SubNav` | `SubNav` | Component, nests as a view function inside it |
| `Topbar` | `Topbar` | Component, with an `actions` slot |
| `Inspector` | `Inspector` | Component, with a `body` slot, emits `RequestedClose` |
| `Icon` | `Icon(h, name)` | View function |

## Start it

From this folder:

```sh
bun run mirror     # gh release download of the pinned @effect/ui tarballs into .mirror/, then a sha256 check
bun install
bun run dev --port 4230
```

`bun run typecheck`, `bun run test` and `bun run build` check it. On a machine without node, run each with `bun --bun`.

## DevTools and the effect-ui MCP entry

Each machine runs one DevTools server for every app in dev: `effect-ui-devtools --dispatch` on port 4774 (`bun run devtools` starts one). In dev, `src/main.ts` provides `DevTools.layer({ server })`, so the app's session shows on that server. The import sits behind `import.meta.env.DEV`, so a production build holds no DevTools client.

| Setting | Default | Used by |
| --- | --- | --- |
| `EFFECT_UI_DEVTOOLS_SERVER` | `http://127.0.0.1:4774` | `DevTools.layer({ server })` in `src/main.ts`, and the MCP entry in `.mcp.json` as `<server>/mcp` |

A port worker runs its app behind a session proxy (`stack-port devtools proxy --port <n>`). It sets the proxy's URL before it starts the dev server and the agent:

```sh
EFFECT_UI_DEVTOOLS_SERVER=http://127.0.0.1:<n> bun run dev --port 4230
```

`.mcp.json` gives agents the `effect-ui` MCP entry. It reads the same variable, so the agent reaches the server or proxy the app reports to. Agents list sessions with `list_sessions`, find instances with `list_instances`, and read a Model with `get_state`.

## Use it in an app

1. Copy `src/components/` into your app's `src/components/`, and `src/main.ts` as your entry.
2. Install `@codecaine-ai/design-system`, and delete `resolve.alias` from `vite.config.ts`. The entry imports the CSS from the package:

   ```ts
   import "@codecaine-ai/design-system/fonts.css"
   import "@codecaine-ai/design-system/tokens.css"
   import "@codecaine-ai/design-system/layout.css"
   ```

3. Write your nav config and render the shell from your root Component. `src/App.ts` shows a full example.

   ```ts
   AppShell(h, {
     props: {
       appName: "Ledger",
       storageKey: "ledger.sidebar",
       sections: resolveNav(sections, pathname),
       title: "Overview",
       initialCollapsed,
       shortcut,
       showActions: true,
       showFooter: true,
       inspector: { title: "Details", open: model.detailsOpen }
     },
     onEmit: { RequestedCloseInspector: () => AppMessage.RequestedCloseInspectorShell() },
     slots: { actions, footer, inspector, main }
   })
   ```

Requirements: `strict` and `exactOptionalPropertyTypes` in `tsconfig.json`. The markup uses only the `ds-` classes and data attributes from `css/layout.css`: no other CSS, no inline styles.

## Differences from the React template

- Props are Schemas, so a nav icon is an `IconName` string, not a node. Swap `Icon.ts` for your icon set.
- Content goes in slots (`actions`, `footer`, `inspector`, `main`). A slot's frame shows only when `showActions` or `showFooter` is true, because a component cannot see whether a slot is filled.
- The entry module reads the browser (stored choice, viewport, user agent) and passes `initialCollapsed` and `shortcut` as props. `init` stays pure, and the first paint is right.
- No `linkComponent`: nav rows are plain links. With `BrowserRouter`, pass the route's path as `pathname`.

## Behavior

The same as the React template: the toggle and Mod+\ collapse the sidebar to the icon rail, only explicit choices persist under `storageKey` (default `ds.sidebar`), rail rows carry a native `title`, `resolveNav` marks one current row by the longest prefix match, and the inspector stays mounted while closed. Opening the inspector moves focus to its close button, and Escape or the close button asks the parent to close it, with focus back on the opener.

## Verification

In a Playwright check on 2026-12-01, the production build matched the React template's markup to the pixel. The check covered the light and dark themes at 1440x900 and 390x844.
