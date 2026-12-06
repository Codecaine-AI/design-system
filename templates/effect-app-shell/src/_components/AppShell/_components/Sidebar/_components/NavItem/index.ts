import { placeOf } from '@codecaine-ai/design-system/place';
import type { Html } from '@effect/ui/html';
import type { NavItemConfig } from '../../types.ts';

export function NavItem<Msg>(h: Html.H<Msg>, item: NavItemConfig, props: {
  collapsed: boolean;
  icon: Html.SvgElement<Msg, never, SVGSVGElement, 'svg'> | undefined;
}) {
  return h.a.key(`row:${item.id}`).attrs({
    ...(item.place ? placeOf(item.place) : {}),
    class: 'ds-nav-item',
    href: item.href,
    'aria-current': item.current ? 'page' : undefined,
    'data-active': item.active && !item.current ? 'true' : undefined,
    title: props.collapsed ? item.label : undefined,
  }).children(
    props.icon && h.span.attrs({ class: 'ds-nav-icon' }).attr('aria-hidden', 'true').children(props.icon),
    h.span.attrs({ class: 'ds-nav-label' }).children(item.label),
  );
}
