/**
 * Viewports at or below this width start with the sidebar collapsed when no
 * choice is stored. It matches the `@media (max-width: 800px)` block in
 * css/layout.css. CSS custom properties cannot be used in media queries, so
 * no breakpoint token exists.
 */
export const NARROW_VIEWPORT_QUERY = "(max-width: 800px)"

/** The sidebar choice the shell stores: only explicit choices are stored. */
export type StoredSidebar = "collapsed" | "expanded"

/** Mod+\ (⌘\ or Ctrl+\). Alt or Shift held means a different shortcut. */
export const isToggleShortcut = (event: {
  readonly key: string
  readonly code: string
  readonly meta: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly shift: boolean
}): boolean =>
  (event.meta || event.ctrl) &&
  !event.alt &&
  !event.shift &&
  (event.key === "\\" || event.code === "Backslash")

/** Shortcut text for tooltips: ⌘\ on Apple platforms, Ctrl+\ elsewhere. */
export const shortcutLabel = (userAgent: string): string =>
  /Mac|iPhone|iPad/.test(userAgent) ? "⌘\\" : "Ctrl+\\"

/**
 * The start state of the sidebar: the stored choice, then `defaultCollapsed`,
 * then collapsed on a narrow viewport. The entry module calls it with what it
 * read from the browser, before the first paint, and passes the result to the
 * shell as `initialCollapsed`, so no width transition plays on load.
 */
export const initialCollapsed = (options: {
  readonly stored: string | null
  readonly defaultCollapsed?: boolean | undefined
  readonly narrow: boolean
}): boolean => {
  if (options.stored === "collapsed" || options.stored === "expanded") {
    return options.stored === "collapsed"
  }
  return options.defaultCollapsed ?? options.narrow
}
