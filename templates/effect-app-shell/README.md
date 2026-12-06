# Effect UI app shell template

Run these commands inside `templates/effect-app-shell`.

```sh
bun run mirror
bun install --frozen-lockfile
bun run test
bun run typecheck
bun run build
bun run dev
```

The template has its own install and uses Effect 4.1.6 with the stack-port
Effect UI pin `0.0.0-9a74c82`. In this checkout, Vite and `tsconfig.json` resolve the
design-system imports (the CSS and `/place`) to the files in the design-system repo. In
your app, use the installed `@codecaine-ai/design-system` package and remove those
aliases and `paths`.

Copy `src/App.ts`, `src/_components/AppShell`, and `src/shared/_components/Icon` into your app.
`src/App.ts` shows how to pass nav, main content, topbar actions, a sidebar
footer, and a controlled inspector.

Run `bunx --bun playwright install chromium` once to install Chromium.
Run `bun run test:browser` to check inspector keyboard and focus behavior.

Load the design-system CSS at the entry point, then mount the component.

```ts
import '@codecaine-ai/design-system/fonts.css';
import '@codecaine-ai/design-system/tokens.css';
import '@codecaine-ai/design-system/layout.css';

import { BrowserHost } from '@effect/ui/html';
import { Effect, Layer } from 'effect';
import { App, readAppProps } from './App.ts';

const root = document.getElementById('root');
if (root !== null) {
  Layer.launch(BrowserHost.mount(App, readAppProps(), root)).pipe(Effect.runFork);
}
```

- Pass a key such as `ledger.sidebar` to `readShellPreferences` before mount. It reads the saved choice, the explicit default, then the 800px breakpoint.
- The toggle button and ⌘\ or Ctrl+\ save explicit choices. The shortcut ignores Alt, Shift, repeats, and previously cancelled key events.
- Give a nav row that opens one record a `place`, such as `{ kind: 'account', id: 'acct_1' }`. The row then carries the place id `account:acct_1` from `placeOf` in `@codecaine-ai/design-system/place`, so a screen capture names that record. A row for a view, such as Reports, has none.
- Pass the current pathname to `resolveNav` on navigation. It marks one exact match or the longest prefix and marks its ancestors active.
- Set `lane` to `text`, `code`, `wide`, or `full`. Set `showActions` and `showFooter` when you fill those slots.
- The parent owns `inspector.open`. Handle `RequestedCloseInspector` to close it. Focus moves to the close button on open and returns to the opener on close.
