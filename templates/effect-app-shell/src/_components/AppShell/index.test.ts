import { checkPlaceIds } from '@codecaine-ai/design-system/place';
import { Html } from '@effect/ui/html';
import { HtmlLocator, HtmlPlay } from '@effect/ui/html/testing';
import { Locator, TestHost } from '@effect/ui/testing';
import { describe, expect, test } from 'bun:test';
import { Effect, Schema } from 'effect';
import { AppShell, type NavSection } from '.';

const sections: ReadonlyArray<NavSection> = [{
  id: 'primary',
  label: 'Primary',
  items: [
    { id: 'home', label: 'Home', href: '/', icon: 'dashboard' },
    {
      id: 'transactions',
      label: 'Transactions',
      href: '/transactions',
      icon: 'list',
      active: true,
      children: [
        { id: 'review', label: 'Review', href: '/transactions/review', current: true },
        { id: 'rules', label: 'Rules', href: '/transactions/rules' },
        { id: 'savings', label: 'Savings', href: '/accounts/acct_savings', place: { kind: 'account', id: 'acct_savings' } },
      ],
    },
    { id: 'checking', label: 'Checking', href: '/accounts/acct_checking', place: { kind: 'account', id: 'acct_checking' } },
    {
      id: 'reports',
      label: 'Reports',
      href: '/reports',
      icon: 'chart',
      children: [{ id: 'monthly', label: 'Monthly', href: '/reports/monthly' }],
    },
  ],
}];

const Fixture = Html.component({
  name: 'AppShellStory',
  props: Schema.Struct({
    inspector: Schema.optionalKey(Schema.Struct({ title: Schema.String, open: Schema.Boolean })),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => AppShell(h, {
    props: { appName: 'Ledger', sections, title: 'Review', ...h.props },
    slots: { main: h.p('Body'), inspector: h.p('Info') },
  }),
});

const shell = Locator.className('ds-shell');

describe('AppShell', () => {
  test('renders an expanded shell with a working skip link', () =>
    Effect.runPromise(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Fixture, {});
      yield* play.expect(shell).toHaveAttribute('data-sidebar', 'expanded');
      yield* play.expect(HtmlLocator.role('link', { name: 'Skip to content' })).toHaveAttribute('href', '#ds-main');
      yield* play.expect(HtmlLocator.role('main')).toHaveAttribute('id', 'ds-main');
      yield* play.expect(HtmlLocator.role('button', { name: 'Toggle sidebar' })).toHaveAttribute('aria-expanded', 'true');
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));

  test('marks the current page and shows only the active section subnav', () =>
    Effect.runPromise(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Fixture, {});
      const review = play.expect(HtmlLocator.role('link', { name: 'Review' }));
      yield* review.toHaveAttribute('aria-current', 'page');
      yield* review.toHaveAttribute('href', '/transactions/review');
      yield* play.expect(HtmlLocator.role('link', { name: 'Transactions' })).toHaveAttribute('data-active', 'true');
      yield* play.expect(HtmlLocator.role('group', { name: 'Transactions' })).toExist();
      yield* play.expect(HtmlLocator.role('link', { name: 'Monthly' })).toBeAbsent();
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));

  test('keeps the inspector mounted while closed and mirrors open on the shell', () =>
    Effect.runPromise(Effect.gen(function*() {
      const inspector = { title: 'Details', open: false };
      const closed = yield* HtmlPlay.make(Fixture, { inspector });
      yield* closed.expect(shell).toHaveAttribute('data-inspector', 'closed');
      yield* closed.expect(HtmlLocator.role('complementary', { name: 'Details' })).toExist();

      const open = yield* HtmlPlay.make(Fixture, { inspector: { ...inspector, open: true } });
      yield* open.expect(shell).toHaveAttribute('data-inspector', 'open');
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));

  test('gives a row that opens a record its place id, and a view row none', () =>
    Effect.runPromise(Effect.gen(function*() {
      const play = yield* HtmlPlay.make(Fixture, {});
      yield* play.expect(HtmlLocator.role('link', { name: 'Checking' })).toHaveAttribute('id', 'account:acct_checking');
      yield* play.expect(HtmlLocator.role('link', { name: 'Savings' })).toHaveAttribute('id', 'account:acct_savings');
      // A row for a view, such as Reports, carries no id.
      const all = (node: TestHost.TestNode): TestHost.TestNode[] =>
        node._tag === 'Element' ? [node, ...node.children.flatMap(all)] : [node];
      const reports = all(play.root.container).find((node) => node._tag === 'Element' && node.attrs.href === '/reports');
      expect(reports?._tag).toBe('Element');
      expect(reports?._tag === 'Element' ? reports.attrs : {}).not.toHaveProperty('id');
      expect(checkPlaceIds(play.root.container)).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
});
