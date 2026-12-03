import type { View } from '@effect/ui';
import type { Html } from '@effect/ui/html';

export function Topbar<Msg>(h: Html.H<Msg>, title: string, actions: View.Outlet | false | undefined) {
  return h.header.attrs({ class: 'ds-topbar' }).children(
    h.h1.attrs({ class: 'ds-topbar-title' }).children(title),
    actions && h.div.attrs({ class: 'ds-topbar-actions' }).children(actions),
  );
}
