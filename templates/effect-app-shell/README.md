# Effect UI app shell template

Copy `src/_components/AppShell` and `src/shared/_components/Icon` into your app.
`src/App.ts` shows how to pass nav, main content, topbar actions, a sidebar
footer, and a controlled inspector. Use Effect 4.1.6 and the stack-port
Effect UI pin `0.0.0-9a74c82`.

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
- Pass the current pathname to `resolveNav` on navigation. It marks one exact match or the longest prefix and marks its ancestors active.
- Set `lane` to `text`, `code`, `wide`, or `full`. Set `showActions` and `showFooter` when you fill those slots.
- The parent owns `inspector.open`. Handle `RequestedCloseInspector` to close it. Focus moves to the close button on open and returns to the opener on close.

From the design-system root, run `bun run mirror`, `bun install --frozen-lockfile`,
then `bun test ./templates` and `bun run typecheck`.
