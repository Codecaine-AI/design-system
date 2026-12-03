import { Component, Mount } from '@effect/ui';
import { Effect, Schema, Stream } from 'effect';
import type { View } from '@effect/ui';
import type { Html } from '@effect/ui/html';

/**
 * Moves focus into the panel when it opens and back to the opener when it
 * closes. A panel that mounts open (a deep link) leaves focus where it is.
 * Focus belongs to the DOM, so it is a mount, not Model state.
 */
const MoveInspectorFocus = Mount.make(
  "MoveInspectorFocus",
  { args: { open: Schema.Boolean } },
  (panel: HTMLElement, { open }, changes) =>
    Effect.suspend(() => {
      let wasOpen = open
      let opener: HTMLElement | null = null
      return Stream.runForEach(changes, ({ open }) =>
        Effect.sync(() => {
          if (open === wasOpen) return
          wasOpen = open
          const doc = panel.ownerDocument
          const root = panel.getRootNode()
          const focused = (root instanceof ShadowRoot ? root.activeElement : null) ?? doc.activeElement
          if (open) {
            opener = focused instanceof HTMLElement ? focused : null
            panel.querySelector<HTMLElement>(".ds-inspector-header button")?.focus({
              preventScroll: true
            })
            return
          }
          if (!focused || focused === doc.body || panel.contains(focused)) {
            opener?.focus({ preventScroll: true })
          }
          opener = null
        }))
    }).pipe(Effect.as(Component.noop))
)

export function Inspector<Msg>(h: Html.H<Msg>, props: {
  id: string;
  title: string;
  open: boolean;
  onClose: Msg;
  content: View.Outlet;
}) {
  return h.aside.attrs({ class: 'ds-inspector', id: props.id, 'aria-label': props.title })
    .onMount(MoveInspectorFocus({ open: props.open })).children(
    h.div.attrs({ class: 'ds-inspector-header' }).children(
      h.h2.attrs({ class: 'ds-inspector-title' }).children(props.title),
      h.button.attrs({
        class: 'ds-shell-icon-button',
        type: 'button',
        'aria-label': `Close ${props.title}`,
      }).on('click', props.onClose).children(
        h.svg.attrs<Record<string, string>>({
          viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
          'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          'aria-hidden': 'true', focusable: 'false',
        }).children(h.path.attr('d', 'M6 6l12 12M18 6 6 18')),
      ),
    ),
    h.div.attrs({ class: 'ds-inspector-body' }).children(props.content),
  );
}
