import { Component, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { Schema } from 'effect';
import { Icon, IconName } from '../../shared/_components/Icon';
import { Inspector } from './_components/Inspector';
import { NavSection, Sidebar } from './_components/Sidebar';
import { Topbar } from './_components/Topbar';
import { StoreSidebarChoice, shellKeys } from './browser.ts';
import { INSPECTOR_ID } from './constants.ts';

export { readShellPreferences } from './browser.ts';
export { NavItemConfig, NavSection, resolveNav } from './_components/Sidebar';

export const Lane = Schema.Literals(['text', 'code', 'wide', 'full']);
export type Lane = typeof Lane.Type;

const Props = Schema.Struct({
  appName: Schema.String,
  sections: Schema.Array(NavSection),
  title: Schema.String,
  lane: Schema.optionalKey(Lane),
  storageKey: Schema.optionalKey(Schema.String),
  initialCollapsed: Schema.optionalKey(Schema.Boolean),
  shortcut: Schema.optionalKey(Schema.String),
  showActions: Schema.optionalKey(Schema.Boolean),
  showFooter: Schema.optionalKey(Schema.Boolean),
  inspector: Schema.optionalKey(Schema.Struct({
    title: Schema.String,
    open: Schema.Boolean,
  })),
});
export type AppShellProps = typeof Props.Type;

export type AppShellMessage = typeof AppShellMessage.Type;
export const AppShellMessage = UiSchema.TaggedEnum({
  ClickedSidebarToggle: {},
  PressedSidebarShortcut: {},
  ClickedInspectorClose: {},
  PressedInspectorEscape: {},
});

const AppShellEvents = UiSchema.TaggedEnum({ RequestedCloseInspector: {} });

const Definition = Html.component({
  name: 'AppShell',
  props: Props,
  model: Schema.Struct({ collapsed: Schema.Boolean }),
  message: AppShellMessage,
  events: AppShellEvents,
  slots: ['main', 'actions', 'footer', 'inspector'],
});

const toggleSidebar = Definition.update(($) => {
  const collapsed = !$.model.collapsed;
  return $.evolve({ collapsed }).run(StoreSidebarChoice.make({
    key: $.props.storageKey ?? 'ds.sidebar',
    value: collapsed ? 'collapsed' : 'expanded',
  }));
});

const closeInspector = Definition.update(($) => $.props.inspector?.open
  ? $.emit(AppShellEvents.RequestedCloseInspector())
  : $.model);

const isIconName = Schema.is(IconName);

export const AppShell = Definition.make({
  init: ({ props }) => ({
    collapsed: props.initialCollapsed ?? false,
  }),
  update: {
    ClickedSidebarToggle: toggleSidebar,
    PressedSidebarShortcut: toggleSidebar,
    ClickedInspectorClose: closeInspector,
    PressedInspectorEscape: closeInspector,
  },
  subscriptions: () => [shellKeys<AppShellMessage>(
    AppShellMessage.PressedSidebarShortcut(),
    AppShellMessage.PressedInspectorEscape(),
  )],
  view: (h, { collapsed }) => {
    const { appName, sections, title, lane, shortcut = 'Ctrl+\\', inspector, showActions, showFooter } = h.props;
    return h.div.class('ds-shell').attrs({
      'data-sidebar': collapsed ? 'collapsed' : 'expanded',
      'data-inspector': inspector?.open ? 'open' : 'closed',
    }).children(
      h.a.class('ds-skip-link').attr('href', '#ds-main').children('Skip to content'),
      Sidebar(h, {
        id: 'ds-sidebar',
        appName,
        sections,
        collapsed,
        shortcut,
        onToggle: AppShellMessage.ClickedSidebarToggle(),
        footer: showFooter && h.slots.footer,
        icon: (name) => isIconName(name) ? Icon(h, name) : undefined,
      }),
      h.div.class('ds-workspace').children(
        Topbar(h, title, showActions && h.slots.actions),
        h.main.class('ds-main').attrs({ id: 'ds-main', tabindex: '-1', 'data-lane': lane }).children(h.slots.main),
      ),
      inspector && Inspector(h, {
        id: INSPECTOR_ID,
        title: inspector.title,
        open: inspector.open,
        onClose: AppShellMessage.ClickedInspectorClose(),
        content: h.slots.inspector,
      }),
    );
  },
}).pipe(Component.provide(StoreSidebarChoice.layer));
