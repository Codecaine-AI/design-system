import { Command, Subscription } from '@effect/ui';
import { Effect, Queue, Schema, Stream } from 'effect';
import { INSPECTOR_ID, NARROW_VIEWPORT_QUERY } from './constants.ts';
import { initialCollapsed, isToggleShortcut, shortcutLabel } from './utils.ts';

const SidebarChoice = Schema.Literals(['collapsed', 'expanded']);

export class StoreSidebarChoice extends Command.Service<StoreSidebarChoice>()('AppShell/StoreSidebarChoice', {
  args: { key: Schema.String, value: SidebarChoice },
}) {
  static readonly layer = this.toLayer(({ key, value }) =>
    Effect.sync(() => {
      try {
        globalThis.window?.localStorage.setItem(key, value);
      } catch {
        // If storage is blocked, the state still works for this page load.
      }
    }),
  );
}

/** Read browser preferences at mount, before the shell's first paint. */
export function readShellPreferences(storageKey = 'ds.sidebar', defaultCollapsed?: boolean) {
  const win = globalThis.window;
  let stored: string | null = null;
  try {
    stored = win?.localStorage.getItem(storageKey) ?? null;
  } catch {
    // Storage can be blocked.
  }
  const narrow = win?.matchMedia?.(NARROW_VIEWPORT_QUERY).matches ?? false;
  return {
    storageKey,
    initialCollapsed: initialCollapsed({ stored, defaultCollapsed, narrow }),
    shortcut: shortcutLabel(win?.navigator.userAgent ?? ''),
  };
}

/** The native event supplies the physical code and whether a handler already cancelled it. */
export function shellKeys<Msg>(toggle: Msg, closeInspector: Msg) {
  return Subscription.make('AppShell/keys', [], () =>
    Stream.callback<Msg>(Effect.fnUntraced(function*(queue) {
      const win = globalThis.window;
      if (!win) return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented) return;
        if (isToggleShortcut(event)) {
          event.preventDefault();
          if (!event.repeat) Queue.offerUnsafe(queue, toggle);
        } else if (
          event.key === 'Escape' && event.target instanceof Node &&
          win.document.getElementById(INSPECTOR_ID)?.contains(event.target)
        ) {
          Queue.offerUnsafe(queue, closeInspector);
        }
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => win.addEventListener('keydown', onKeyDown)),
        () => Effect.sync(() => win.removeEventListener('keydown', onKeyDown)),
      );
    })),
  );
}
