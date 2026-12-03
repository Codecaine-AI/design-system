import type { Html } from '@effect/ui/html';

export function SidebarToggle<Msg>(h: Html.H<Msg>, props: {
  collapsed: boolean;
  controls: string;
  shortcut: string;
  onToggle: Msg;
}) {
  const { collapsed, controls, shortcut, onToggle } = props;
  return h.button.attrs({
    class: 'ds-shell-icon-button ds-sidebar-toggle',
    type: 'button',
    'aria-label': 'Toggle sidebar',
    'aria-expanded': collapsed ? 'false' : 'true',
    'aria-controls': controls,
    'aria-keyshortcuts': 'Meta+\\ Control+\\',
    title: `${collapsed ? 'Expand' : 'Collapse'} sidebar (${shortcut})`,
  }).on('click', onToggle).children(
    h.svg.attrs<Record<string, string>>({
      viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
      'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      'aria-hidden': 'true', focusable: 'false',
    }).children(
      h.rect.attrs({ x: '3', y: '3', width: '18', height: '18', rx: '2' }),
      h.path.attr('d', 'M9 3v18'),
      h.path.attrs({ class: 'ds-sidebar-toggle-arrow' }).attr('d', 'm16 9-3 3 3 3'),
    ),
  );
}
