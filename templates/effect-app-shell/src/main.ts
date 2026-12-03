import '@codecaine-ai/design-system/fonts.css';
import '@codecaine-ai/design-system/tokens.css';
import '@codecaine-ai/design-system/layout.css';

import { BrowserHost } from '@effect/ui/html';
import { Effect, Layer } from 'effect';
import { App, readAppProps } from './App.ts';

const devtools = import.meta.env.DEV
  ? (await import('@effect/ui-devtools')).DevTools.layer({
    server: import.meta.env.EFFECT_UI_DEVTOOLS_SERVER ?? 'http://127.0.0.1:4774',
  })
  : Layer.empty;

// index.html provides the mount element.
const root = document.getElementById('root')!;
const app = BrowserHost.mount(App, readAppProps(), root).pipe(Layer.provide(devtools));
Layer.launch(app).pipe(Effect.runFork);
