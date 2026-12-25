import { Browser } from "arcadekit/browser"
import { Effect } from "effect"
import { center, laps, length } from "../race/course.ts"
import { Race } from "../race/craft.ts"
import type { createWorld } from "../world/view.ts"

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

export function raceScreen(world: ReturnType<typeof createWorld>) {
  return Browser.node(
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
      const ready = m.charge === 1 && !m.boost
      return h.div.class("race").children(
        h.viewport(world.view, { label: "Solstice Canyon. Steer with A and D, Space to boost." }),
        h.div.class("hud" + (m.hit ? " collision" : m.boost ? " boost" : "")).children(
          h.div
            .class("standings")
            .children(
              h.div(h.small("Position"), h.strong(String(place)), h.span(" / " + (rivals.length + 1))),
              h.div(h.small("Lap"), h.strong(String(lap)), h.span(" / " + laps))
            ),
          h.div.class("clock").children(h.small("Race time"), h.strong(time(ticks))),
          h.svg.attrs({ class: "map", viewBox: "0 0 188 168", "aria-hidden": "true" }).children(
            h.polygon.attrs({ points: outline, stroke: "#08101ca6", "stroke-width": "10", fill: "none" }),
            h.polygon.attrs({ points: outline, stroke: "#fff", "stroke-width": "4", fill: "none" }),
            ...[...rivals, m].map(r => {
              const [cx, cy] = position(r.distance)
              return h.circle.attrs({
                cx: String(cx),
                cy: String(cy),
                r: r === m ? "8" : "5",
                fill: r === m ? "#dcff33" : "#04daff",
                stroke: "#161b25",
                "stroke-width": "2"
              })
            })
          ),
          h.div
            .class("telemetry")
            .children(
              h.strong(String(Math.round(m.speed * 3.6))),
              h.small(" km/h"),
              h.div.class("meter").children(h.div.style({ width: 100 * m.charge + "%" })),
              h.small(
                m.boost ? "Boost active" : ready ? "Boost ready" : "Charging " + Math.floor(m.charge * 100) + "%"
              )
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
      )
    })
  )
}
