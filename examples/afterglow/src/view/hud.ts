/** The instruments. A second view of the race, in HTML, that lies over the first one. */
import { Browser } from "arcadekit/browser"
import type { Standing } from "../race/board.ts"
import { handling } from "../race/handling.ts"
import { clockAt, player, RaceLogic } from "../race/race.ts"
import { mapOf } from "./map.ts"
import { liveries } from "./liveries.ts"
import { clock, colour, dial, ending } from "./words.ts"

/** Seconds that news stays up. */
const fresh = 2.6

/** The one line in the middle of the screen, or nothing. It follows from the board, so nobody has to clear it. */
function news({ best, lap, last, since, spent }: Standing, time: number, laps: number) {
  if (time < -3) return { text: "Ready", tone: "calm" }
  if (time < 0) return { text: String(Math.ceil(-time)), tone: "count" }
  if (time < 1) return { text: "Go", tone: "count" }
  if (lap > 0 && time - since < fresh) {
    if (lap === laps - 1) return { text: "Final lap", note: clock(last), tone: "loud" }
    return { text: `Lap ${lap + 1}`, note: last === best && lap > 1 ? `${clock(last)}  best` : clock(last), tone: "calm" }
  }
  if (spent) return { text: "Reactor out", tone: "alarm" }
  return undefined
}

export const Hud = Browser.scene(RaceLogic).make({
  view(h, { board }) {
    const { course, laps } = h.props
    const mine = board[player]!
    const time = clockAt(h.tick)
    const map = mapOf(course)
    const latest = news(mine, time, laps)
    const field = board.map((craft, index) => ({ ...craft, index, livery: liveries[index]! })).sort((a, b) => a.rank - b.rank)

    return h.div.class("hud").children(
      h.section.class("rank").children(
        h.p.class("place").children(h.strong(String(mine.rank)), h.small(ending(mine.rank))),
        h.ol(...field.map(({ index, rank, livery, distance }) =>
          h.li.key(livery.name).class(index === player ? "you" : "").style({ order: String(rank) }).children(
            h.i.style({ background: colour(livery.accent) }),
            h.span(livery.name),
            h.small(index === player || time < 0 ? "" : gapOf(distance - mine.distance, mine.speed))
          )
        ))
      ),
      h.section.class("times").children(
        h.p.class("lap").children(h.small("Lap"), h.strong(String(Math.min(mine.lap + 1, laps))), h.small(`/ ${laps}`)),
        h.p.class("clock").children(clock(time)),
        h.dl(
          h.dt("Last"), h.dd(clock(mine.last || null)),
          h.dt("Best"), h.dd(clock(mine.best || null))
        )
      ),
      h.svg.class("map").attrs({ viewBox: "0 0 100 100", "aria-hidden": "true" }).children(
        h.path.attr("d", map.outline),
        ...field.toReversed().map(({ index, livery, distance, offset }) => {
          const [cx, cy] = map.at(distance, offset)
          return h.circle.key(livery.name).attrs({
            cx: cx.toFixed(1), cy: cy.toFixed(1), r: index === player ? "3.4" : "2", fill: colour(livery.accent)
          })
        })
      ),
      h.section.class(`drive${mine.heat > 0.5 ? " burning" : ""}${mine.spent ? " spent" : ""}${mine.draft > 0.25 ? " drafting" : ""}`).children(
        h.p.class("speed").children(h.strong(String(dial(mine.speed))), h.small("km/h")),
        h.div.class("energy").attrs({
          role: "meter", "aria-label": "Reactor", "aria-valuemin": "0", "aria-valuemax": "100",
          "aria-valuenow": String(Math.round(mine.energy * 100))
        }).children(h.i.style({ transform: `scaleX(${mine.energy.toFixed(3)})` })),
        h.p.class("wake").children(mine.draft > 0.25 ? "In the wake" : mine.heat > 0.5 ? "Burning" : "Reactor")
      ),
      h.div.attr("role", "status").children(latest && h.p.key(latest.text).class(`news ${latest.tone}`).children(
        h.strong(latest.text), latest.note !== undefined && h.small(latest.note)
      ))
    )
  }
})

/** The metres to another craft, in the seconds they take. */
const gapOf = (metres: number, speed: number) =>
  `${metres > 0 ? "+" : "−"}${(Math.abs(metres) / Math.max(speed, handling.cruise * 0.5)).toFixed(1)}`
