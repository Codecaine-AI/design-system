import { BrowserHost } from '@effect/ui/html';
import { Effect, Layer } from 'effect';
import layout from '../../../css/layout.css?inline';
import tokens from '../../../dist/css/tokens.css?inline';
import { App, readAppProps } from '../src/App.ts';

const shadow = document.getElementById('host')?.attachShadow({ mode: 'open' });
if (shadow !== undefined) {
  const theme = document.createElement('style');
  theme.textContent = tokens;
  document.head.append(theme);
  const style = document.createElement('style');
  style.textContent = layout;
  const root = document.createElement('div');
  shadow.append(style, root);
  Layer.launch(BrowserHost.mount(App, readAppProps(), root)).pipe(Effect.runFork);
}
