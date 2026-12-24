/** One store of energy pays for speed and for mistakes. Wakes and chargers fill it again. */
import { Scalar } from "arcadekit/math"
import { Phase, Query, System } from "arcadekit/ecs"
import { gap, trackOf } from "../../track/index.ts"
import { Circuit, Helm, Pilot, Place, racing, Reactor } from "../craft.ts"
import { Flamedout } from "../events.ts"
import { handling } from "../handling.ts"

const Burn = System.define("Burn", {
  phase: Phase.intent,
  query: Query.make({ read: { pilot: Pilot, helm: Helm }, write: { reactor: Reactor } }),
  emits: [Flamedout]
}).make(({ rows, dt, emit }) => {
  const { burn, kick, spent, trickle } = handling
  rows.forEach(({ pilot, helm, reactor }) => {
    if (reactor.energy <= 0 && !reactor.spent) {
      reactor.spent = 1
      emit(new Flamedout({ craft: pilot.craft }))
    } else if (reactor.energy > spent.until) reactor.spent = 0

    const lit = helm.burn > 0 && !reactor.spent
    reactor.heat += (Number(lit) - reactor.heat) * burn.warmup * dt
    reactor.kick = Math.max(0, reactor.kick - dt / kick.lasts)
    reactor.energy = Scalar.clamp(reactor.energy + (lit ? -burn.cost : trickle) * dt, 0, 1)
  })
}).pipe(racing)

/** The wake of a craft pulls the one behind it along and charges its reactor. */
const Draft = System.define("Draft", {
  phase: Phase.intent,
  queries: {
    behind: Query.make({ read: { place: Place }, write: { reactor: Reactor } }),
    ahead: Query.make({ read: { place: Place } })
  },
  read: { circuit: Circuit }
}).make(({ queries, resources, dt }) => {
  const track = trackOf(resources.circuit.course)
  const { reach, width, charge } = handling.wake
  queries.behind.forEach(({ place, reactor }) => {
    let pull = 0
    queries.ahead.forEach(other => {
      const lead = gap(track, place.distance, other.place.distance)
      const aside = Math.abs(other.place.offset - place.offset)
      if (lead > handling.hull.length && lead < reach && aside < width) pull = Math.max(pull, 1 - lead / reach)
    })
    reactor.draft += (pull - reactor.draft) * 5 * dt
    reactor.energy = Math.min(1, reactor.energy + reactor.draft * charge * dt)
  })
}).pipe(racing)

export const reactors = System.group(Burn, Draft)
