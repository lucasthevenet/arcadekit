/** The board: what a race shares about each craft, in plain data and in order of craft number. */
import { Schema } from "effect"
import type { Query } from "arcadekit/ecs"
import type { Crafts } from "./craft.ts"

/** One craft. Lengths are metres and times are seconds. `last`, `best` and `finish` are 0 until they happen. */
export const Standing = Schema.Struct({
  rank: Schema.Int,
  lap: Schema.Int,
  distance: Schema.Finite,
  offset: Schema.Finite,
  speed: Schema.Finite,
  energy: Schema.Finite,
  heat: Schema.Finite,
  draft: Schema.Finite,
  scrape: Schema.Finite,
  spent: Schema.Boolean,
  /** When the running lap began. */
  since: Schema.Finite,
  last: Schema.Finite,
  best: Schema.Finite,
  finish: Schema.Finite
})
export type Standing = typeof Standing.Type

type Row = Omit<Query.Snapshot<typeof Crafts>, "entity">

/** Craft that are home come first, by their time. The others follow by how far they got. */
const before = (a: Row, b: Row) =>
  a.log.finish > 0 && b.log.finish > 0 ? a.log.finish - b.log.finish
    : a.log.finish > 0 ? -1
    : b.log.finish > 0 ? 1
    : b.place.distance - a.place.distance

export function boardOf(rows: readonly Row[]): readonly Standing[] {
  const order = [...rows].sort((a, b) => before(a, b) || a.pilot.craft - b.pilot.craft)
  return rows.map(row => {
    const { place, motion, reactor, hull, log } = row
    return {
      rank: order.indexOf(row) + 1,
      distance: place.distance, offset: place.offset, speed: motion.speed,
      energy: reactor.energy, heat: reactor.heat, draft: reactor.draft, spent: reactor.spent === 1,
      scrape: hull.scrape,
      lap: log.lap, since: log.since, last: log.last, best: log.best, finish: log.finish
    }
  })
}
