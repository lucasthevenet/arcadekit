import { Browser } from "arcadekit/browser"
import { Effect } from "effect"
import { center, laps, length } from "../race/course.ts"
import { Race } from "../race/craft.ts"
import { boostSpeed } from "../race/pilot.ts"

const two = (n: number) => String(n).padStart(2, "0")
export function time(ticks: number) {
  const cs = Math.max(0, Math.round((100 * ticks) / 60))
  return two(Math.floor(cs / 6000)) + ":" + two(Math.floor(cs / 100) % 60) + "." + two(cs % 100)
}

const position = (d: number) => {
  const p = center(d)
  return [p.x / 5 + 8, p.z / 5 + 80] as const
}
export const outline = Array.from({ length: 160 }, (_, i) => position((i * length) / 160).join(",")).join(" ")

export const hud = Browser.node(
  Race,
  Effect.fnUntraced(function* (h, race) {
    const m = yield* race.pilot
    const ticks = yield* race.clock
    const rivals = yield* race.rivals
    const place = yield* race.place
    const lap = Math.min(laps, m.splits.length + 1)
    const count = ticks < 0 ? String(Math.ceil(-ticks / 60)) : ticks < 45 ? "GO" : ""
    const lastLap = m.splits.at(-1)
    const showLap = lastLap && ticks - m.splits.reduce((a, b) => a + b, 0) < 110
    const power = m.boost ? "active" : m.charge === 1 ? "ready" : "charging"
    const progress = Math.min(1, m.distance / length - (lap - 1))
    return h.div.class("hud" + (m.hit ? " collision" : m.boost ? " boost" : "")).children(
      h.div
        .class("standings")
        .children(
          h.div(h.small("Position"), h.strong(String(place)), h.span(" / " + (rivals.length + 1))),
          h.div(h.small("Lap"), h.strong(String(lap)), h.span(" / " + laps))
        ),
      h.div.class("clock").children(h.small("Race time"), h.strong(time(ticks))),
      h.svg.attrs({ class: "map", viewBox: "0 0 188 168", "aria-hidden": "true" }).children(
        h.polygon.attrs({ points: outline, stroke: "#070f20", "stroke-width": "12", fill: "#09142570" }),
        h.polygon.attrs({ points: outline, stroke: "#eff6ff", "stroke-width": "5", fill: "none" }),
        h.polygon.attrs({
          points: outline,
          fill: "none",
          stroke: "var(--lime)",
          "stroke-width": "5",
          "stroke-dasharray": progress + " 1",
          pathLength: "1"
        }),
        ...[...rivals, m].map(r => {
          const [cx, cy] = position(r.distance)
          return h.circle.attrs({
            cx: String(cx),
            cy: String(cy),
            r: r === m ? "9" : "6",
            fill: r === m ? "#dcff33" : "#04daff",
            stroke: "#161b25",
            "stroke-width": "2"
          })
        })
      ),
      h.div
        .class("telemetry " + power)
        .children(
          h.div.class("speed").children(h.strong(String(Math.round(m.speed * 3.6))), h.small("km/h")),
          h.div
            .class("tach")
            .children(h.div.style({ width: Math.min(100, (100 * m.speed) / boostSpeed) + "%" })),
          h.div.class("meter").children(h.div.style({ width: 100 * m.charge + "%" })),
          h.small(power === "charging" ? "Charging " + Math.floor(m.charge * 100) + "%" : "Boost " + power)
        ),
      count
        ? h.div.class("count").children(count)
        : showLap
          ? h.div.class("split").children("Lap " + m.splits.length + "   " + time(lastLap))
          : null,
      h.div
        .class("thumbs")
        .children(
          h.span.class("left").attr("aria-label", "Left"),
          h.span.class("right").attr("aria-label", "Right"),
          h.span("Brake"),
          h.span("Boost")
        )
    )
  })
)
