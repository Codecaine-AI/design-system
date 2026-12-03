import type { Html } from '@effect/ui/html';
import type { NavItemConfig } from '../../types.ts';

/** Shows the nested rows under the section that holds the page. */
export function SubNav<Msg>(h: Html.H<Msg>, id: string, label: string, items: ReadonlyArray<NavItemConfig>): Html.Element<Msg, never, Html.Events, HTMLDivElement, 'div'> {
  return h.div.key(`subnav:${id}`).class('ds-subnav').attrs({ role: 'group', 'aria-label': label }).children(
    items.flatMap((item) => [
      h.a.key(`row:${item.id}`).class('ds-subnav-item').attrs({
        href: item.href,
        'aria-current': item.current ? 'page' : undefined,
        'data-active': item.active && !item.current ? 'true' : undefined,
      }).children(item.label),
      item.children?.length && (item.current || item.active)
        ? SubNav(h, item.id, item.label, item.children)
        : null,
    ]),
  );
}
