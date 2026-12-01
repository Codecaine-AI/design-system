import { Schema } from "effect"
import { IconName } from "../Icon.ts"

/** One row of the sidebar nav, with its subnav. */
export interface NavItemConfig {
  readonly id: string
  readonly label: string
  readonly href: string
  /** Required in practice for top-level items: the collapsed rail shows only icons. */
  readonly icon?: IconName
  /** The exact current page: `aria-current="page"`. Set by `resolveNav`. */
  readonly current?: boolean
  /** Holds the current page below it: `data-active="true"`. Set by `resolveNav`. */
  readonly active?: boolean
  /** Draws a `.ds-sidebar-divider` after this item. */
  readonly dividerAfter?: boolean
  /** Subnav. Rendered only while this item is current or active. */
  readonly children?: ReadonlyArray<NavItemConfig>
}

export const NavItemConfig: Schema.Codec<NavItemConfig> = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  href: Schema.String,
  icon: Schema.optionalKey(IconName),
  current: Schema.optionalKey(Schema.Boolean),
  active: Schema.optionalKey(Schema.Boolean),
  dividerAfter: Schema.optionalKey(Schema.Boolean),
  children: Schema.optionalKey(
    Schema.Array(Schema.suspend((): Schema.Codec<NavItemConfig> => NavItemConfig))
  )
})

export const NavSection = Schema.Struct({
  id: Schema.String,
  /** Accessible name of the `<nav>`. */
  label: Schema.String,
  /** Shows the label as a visible `.ds-nav-heading` (hidden in the rail). */
  showHeading: Schema.optionalKey(Schema.Boolean),
  /** `"end"` pushes this nav to the bottom of the sidebar. */
  placement: Schema.optionalKey(Schema.Literals(["start", "end"])),
  items: Schema.Array(NavItemConfig)
})
export type NavSection = typeof NavSection.Type

/** True when an item's subnav shows: it has children and holds the page. */
export const showsSubnav = (item: NavItemConfig): boolean =>
  item.children !== undefined &&
  item.children.length > 0 &&
  (item.current === true || item.active === true)

/** The one item that matches the page, with the items above it. */
interface Match {
  readonly chain: ReadonlyArray<NavItemConfig>
  readonly exact: boolean
  readonly href: string
}

/**
 * Marks the nav for `pathname`. One item matches the page: the deepest item
 * whose href equals it, or, when no href equals it, the item with the longest
 * href that is a path prefix of it. An exact match is `current`
 * (`aria-current="page"`). A prefix match and every item above the match are
 * `active` (`data-active="true"`), so a parent that shares its child's href is
 * active, not current. Query, hash and a trailing slash are ignored. Returns a
 * new tree; `sections` is unchanged.
 */
export const resolveNav = (
  sections: ReadonlyArray<NavSection>,
  pathname: string
): ReadonlyArray<NavSection> => {
  const match = findMatch(sections, normalizePath(pathname))
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => markItem(item, match))
  }))
}

const findMatch = (
  sections: ReadonlyArray<NavSection>,
  path: string
): Match | null => {
  let best: Match | null = null
  const visit = (
    items: ReadonlyArray<NavItemConfig>,
    above: ReadonlyArray<NavItemConfig>
  ) => {
    for (const item of items) {
      const chain = [...above, item]
      const href = normalizePath(item.href)
      const exact = href === path
      // '/' never prefixes: `${'/'}/` is '//', which no normalized path starts with.
      if (exact || path.startsWith(`${href}/`)) {
        const candidate = { chain, exact, href }
        if (beats(candidate, best)) best = candidate
      }
      if (item.children) visit(item.children, chain)
    }
  }
  for (const section of sections) visit(section.items, [])
  return best
}

/** Exact beats prefix; a longer prefix beats a shorter one; then deeper wins; ties keep the first in nav order. */
const beats = (candidate: Match, best: Match | null): boolean => {
  if (!best) return true
  if (candidate.exact !== best.exact) return candidate.exact
  if (!candidate.exact && candidate.href.length !== best.href.length) {
    return candidate.href.length > best.href.length
  }
  return candidate.chain.length > best.chain.length
}

const markItem = (item: NavItemConfig, match: Match | null): NavItemConfig => {
  const children = item.children?.map((child) => markItem(child, match))
  const onPath = match?.chain.includes(item) ?? false
  const current = onPath && match?.exact === true &&
    match.chain[match.chain.length - 1] === item
  const active = onPath && !current
  return children ? { ...item, current, active, children } : { ...item, current, active }
}

const normalizePath = (path: string): string => {
  const end = path.search(/[?#]/)
  const bare = end === -1 ? path : path.slice(0, end)
  return bare.length > 1 && bare.endsWith("/") ? bare.slice(0, -1) : bare
}
