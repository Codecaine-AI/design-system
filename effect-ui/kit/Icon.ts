import type { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { iconNames, icons } from "../icons.ts"

/** A lucide icon name from `icons.ts`, as a Schema, for props: `icon: Schema.optionalKey(IconName)`. */
export const IconName = Schema.Literals(iconNames)
export type IconName = typeof IconName.Type

/** The SVG shapes lucide draws with. */
const shape = <M>(h: Html.H<M>, tag: string) => {
  switch (tag) {
    case "circle":
      return h.circle
    case "ellipse":
      return h.ellipse
    case "line":
      return h.line
    case "polygon":
      return h.polygon
    case "polyline":
      return h.polyline
    case "rect":
      return h.rect
    default:
      return h.path
  }
}

export interface IconOptions {
  /** Width and height in px. Defaults to 24, as in lucide. A button's CSS can size it instead. */
  readonly size?: number
  /** More classes after `lucide lucide-<name>`. */
  readonly class?: string
}

/**
 * A decorative lucide icon: `Icon(h, "x")`. It renders the markup of the
 * lucide-react component (`<X />`): the same attributes, the classes
 * `lucide lucide-<name>`, and `aria-hidden="true"`. It strokes
 * `currentColor`, so it takes the text color of its parent.
 *
 * The names come from `icons.ts`, which `scripts/icons.ts` writes from the
 * lucide package. Give the control around the icon its own accessible name.
 */
export const Icon = <M>(h: Html.H<M>, name: IconName, options: IconOptions = {}) => {
  const size = String(options.size ?? 24)
  return h.svg.attrs({
    xmlns: "http://www.w3.org/2000/svg",
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  }).class("lucide", `lucide-${name}`, options.class).children(
    ...icons[name].map(([tag, attrs]) => shape(h, tag).attrs(attrs))
  )
}
