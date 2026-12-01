import type { Html } from "@effect/ui/html"
import { Schema } from "effect"

// The template's example icon set. Swap in your app's icons: the shell only
// needs an <svg> that strokes currentColor. Each glyph is drawn on a 24px grid.
export const IconName = Schema.Literals([
  "dashboard",
  "list",
  "chart",
  "wallet",
  "link",
  "bot",
  "settings"
])
export type IconName = typeof IconName.Type

const glyph = <M>(h: Html.H<M>, name: IconName) => {
  const dot = (cx: string, cy: string, r: string) =>
    h.circle.attrs({ cx, cy, r, fill: "currentColor", stroke: "none" })
  switch (name) {
    case "dashboard":
      return [
        h.rect.attrs({ x: "4", y: "4", width: "7", height: "16", rx: "1.5" }),
        h.rect.attrs({ x: "13", y: "4", width: "7", height: "7", rx: "1.5" }),
        h.rect.attrs({ x: "13", y: "13", width: "7", height: "7", rx: "1.5" })
      ]
    case "list":
      return [
        h.path.attr("d", "M9 7h11M9 12h11M9 17h11"),
        dot("5", "7", "1.1"),
        dot("5", "12", "1.1"),
        dot("5", "17", "1.1")
      ]
    case "chart":
      return [
        h.rect.attrs({ x: "4", y: "13", width: "4", height: "7", rx: "1" }),
        h.rect.attrs({ x: "10", y: "9", width: "4", height: "11", rx: "1" }),
        h.rect.attrs({ x: "16", y: "4", width: "4", height: "16", rx: "1" })
      ]
    case "wallet":
      return [
        h.rect.attrs({ x: "3", y: "5.5", width: "18", height: "14", rx: "2.5" }),
        h.path.attr("d", "M21 10.5h-4.5a2 2 0 0 0 0 4H21"),
        dot("17", "12.5", "0.9")
      ]
    case "link":
      return [
        h.g.attr("transform", "rotate(-45 12 12)").children(
          h.rect.attrs({ x: "2.5", y: "8.5", width: "11", height: "7", rx: "3.5" }),
          h.rect.attrs({ x: "10.5", y: "8.5", width: "11", height: "7", rx: "3.5" })
        )
      ]
    case "bot":
      return [
        h.rect.attrs({ x: "4.5", y: "8", width: "15", height: "11", rx: "3" }),
        h.path.attr("d", "M12 8V5M10.5 16h3"),
        h.circle.attrs({ cx: "12", cy: "4", r: "1" }),
        dot("9.5", "13", "1"),
        dot("14.5", "13", "1")
      ]
    case "settings":
      return [
        h.path.attr("d", "M6 4v4M6 12v8M12 4v10M12 18v2M18 4v2M18 10v10"),
        h.circle.attrs({ cx: "6", cy: "10", r: "2" }),
        h.circle.attrs({ cx: "12", cy: "16", r: "2" }),
        h.circle.attrs({ cx: "18", cy: "8", r: "2" })
      ]
  }
}

/** A decorative stroke icon: `Icon(h, "chart")`. */
export const Icon = <M>(h: Html.H<M>, name: IconName) =>
  StrokeSvg(h).attrs({ width: "24", height: "24" }).children(...glyph(h, name))

/**
 * The <svg> frame every shell glyph shares: a 24px grid stroked in
 * currentColor, hidden from assistive tech. Returns the builder, so the
 * caller adds the children.
 */
export const StrokeSvg = <M>(h: Html.H<M>) =>
  h.svg.attrs({
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.75",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true"
  })
    // SVG 1.1's focusable, which old Edge still reads; not in the SVG 2 attribute types.
    .attrs({ focusable: "false" } as Record<string, string>)
