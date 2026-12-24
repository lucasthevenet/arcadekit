import type { Fighter } from "../fight/model.ts"
import { maxGold } from "../fight/model.ts"
import { stick, thumbs } from "../game/thumbs.ts"
import { Menu } from "../game/menu.ts"
import type { H } from "./ink.ts"

const place = ({ height, width, x, y }: typeof stick) =>
  ({ left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`, height: `${height * 100}%` })

/** Draws the zones that `thumbs.ts` listens to. The fingers never touch these elements: the host reads the screen. */
export function thumbpad(h: H, f: Fighter) {
  return h.div.class("thumbs").children(
    h.svg.attrs({ class: "stick", viewBox: "0 0 120 120", "aria-hidden": "true" }).style(place(stick)).children(
      h.path.attr("d", "M60 8a52 52 0 1 0 .1 0"),
      h.path.attrs({ class: "way", d: "M60 17l10 12H50zM60 103l10-12H50zM17 60l12-10v20zM103 60 91 50v20z" })
    ),
    ...thumbs.map(({ action, name, zone }) =>
      h.span.key(action.id).class("thumb", name === "Art" && f.gold === maxGold && "ready").style(place(zone))
        .children(h.span(name))),
    h.button.class("halt").attrs({ type: "button", "aria-label": "Pause" }).on("click", Menu.Back).children(h.i, h.i)
  )
}
