import type { View } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import { NavItem } from './_components/NavItem';
import { SidebarToggle } from './_components/SidebarToggle';
import { SubNav } from './_components/SubNav';
import type { NavSection } from './types.ts';

export { NavItemConfig, NavSection } from './types.ts';
export { resolveNav } from './utils.ts';

export function Sidebar<Msg>(h: Html.H<Msg>, props: {
  id: string;
  appName: string;
  sections: ReadonlyArray<NavSection>;
  collapsed: boolean;
  shortcut: string;
  onToggle: Msg;
  footer: View.Outlet | false | undefined;
  icon: (name: string) => Html.SvgElement<Msg, never, SVGSVGElement, 'svg'> | undefined;
}) {
  const { id, appName, sections, collapsed, shortcut, onToggle, footer, icon } = props;
  return h.aside.attrs({ class: 'ds-sidebar', id, 'aria-label': 'Sidebar' }).children(
    h.div.attrs({ class: 'ds-sidebar-header' }).children(
      h.span.attrs({ class: 'ds-sidebar-title' }).children(appName),
      SidebarToggle(h, { collapsed, controls: id, shortcut, onToggle }),
    ),
    h.div.attrs({ class: 'ds-sidebar-body' }).children(
      sections.map((section) => {
        const headingId = `${id}-${section.id}`;
        return h.nav.key(section.id).attrs({
          class: 'ds-nav',
          'data-placement': section.placement === 'end' ? 'end' : undefined,
          'aria-label': section.showHeading ? undefined : section.label,
          'aria-labelledby': section.showHeading ? headingId : undefined,
        }).children(
          section.showHeading && h.p.attrs({ class: 'ds-nav-heading' }).attr('id', headingId).children(section.label),
          section.items.flatMap((item) => {
            const glyph = item.icon === undefined ? undefined : icon(item.icon);
            return [
              NavItem(h, item, { collapsed, icon: glyph }),
              item.children?.length && (item.current || item.active)
                ? SubNav(h, item.id, item.label, item.children)
                : null,
              item.dividerAfter && h.hr.key(`divider:${item.id}`).attrs({ class: 'ds-sidebar-divider' }),
            ];
          }),
        );
      }),
    ),
    footer && h.div.attrs({ class: 'ds-sidebar-footer' }).children(footer),
  );
}
