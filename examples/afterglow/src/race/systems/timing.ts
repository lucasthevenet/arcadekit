/** The timekeeper. It notes the instant between two ticks at which a craft crossed the line, not just the tick. */
import { Phase, Query, System } from "arcadekit/ecs"
import { trackOf } from "../../track/index.ts"
import { Before, Circuit, Log, Pilot, Place, racing } from "../craft.ts"
import { Finished, Lapped } from "../events.ts"
import { lights } from "../handling.ts"

export const Timing = System.define("Timing", {
  phase: Phase.gameplay,
  queries: {
    crossing: Query.make({ read: { place: Place, before: Before }, write: { log: Log, pilot: Pilot } }),
    field: Query.make({ read: { log: Log } })
  },
  read: { circuit: Circuit },
  emits: [Lapped, Finished]
}).make(({ queries, resources, tick, dt, emit }) => {
  const { laps, course } = resources.circuit
  const { length } = trackOf(course)
  const home: { readonly craft: number; readonly time: number }[] = []
  queries.crossing.forEach(({ place, before, log, pilot }) => {
    const line = (log.lap + 1) * length
    if (log.finish > 0 || place.distance < line) return
    const now = (tick - lights - (place.distance - line) / (place.distance - before.distance)) * dt
    const time = now - log.since
    const best = log.best === 0 || time < log.best
    log.lap++
    log.since = now
    log.last = time
    if (best) log.best = time
    emit(new Lapped({ craft: pilot.craft, lap: log.lap, time, best }))
    if (log.lap < laps) return

    log.finish = now
    // The race goes on around whoever is home, so the autopilot takes the craft from here.
    pilot.seat = -1
    home.push({ craft: pilot.craft, time: now })
  })
  // Several may take the flag within one tick, so nobody is placed before all of them are timed.
  for (const { craft, time } of home) {
    let rank = 1
    queries.field.forEach(({ log }) => { if (log.finish > 0 && log.finish < time) rank++ })
    emit(new Finished({ craft, rank, time }))
  }
}).pipe(racing)
