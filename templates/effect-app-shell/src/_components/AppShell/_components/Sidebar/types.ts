import { Schema } from 'effect';

export const NavItemConfig: Schema.Codec<NavItemConfig> = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  href: Schema.String,
  /** Icon name. In the collapsed rail, only the icon is visible. */
  icon: Schema.optionalKey(Schema.String),
  current: Schema.optionalKey(Schema.Boolean),
  active: Schema.optionalKey(Schema.Boolean),
  dividerAfter: Schema.optionalKey(Schema.Boolean),
  children: Schema.optionalKey(Schema.Array(Schema.suspend(() => NavItemConfig))),
});

export interface NavItemConfig {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly icon?: string;
  readonly current?: boolean;
  readonly active?: boolean;
  readonly dividerAfter?: boolean;
  readonly children?: ReadonlyArray<NavItemConfig>;
}

export const NavSection = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  showHeading: Schema.optionalKey(Schema.Boolean),
  placement: Schema.optionalKey(Schema.Literals(['start', 'end'])),
  items: Schema.Array(NavItemConfig),
});
export type NavSection = typeof NavSection.Type;
