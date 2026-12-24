/** What a craft runs into: its rivals, the rails, and the pads and lanes painted on the road. */
import { Phase, Query, System } from "arcadekit/ecs"
import { gap, sample, span, trackOf } from "../../track/index.ts"
import { Before, Circuit, Hull, Motion, Pilot, Place, racing, Reactor } from "../craft.ts"
import { Bumped, Kicked, Struck } from "../events.ts"
import { handling, strips } from "../handling.ts"

const Shoves = Query.make({ read: { pilot: Pilot }, write: { place: Place, motion: Motion } })

/** Two craft that overlap part sideways and trade their slide. The one that rammed also gives up a little speed. */
const Bump = System.define("Bump", {
  phase: Phase.contacts,
  queries: { a: Shoves, b: Shoves },
  read: { circuit: Circuit },
  emits: [Bumped]
}).make(({ queries, resources, emit }) => {
  const track = trackOf(resources.circuit.course)
  const { bump, hull: { length, width } } = handling
  queries.a.forEach(a => queries.b.forEach(b => {
    if (b.entity.index <= a.entity.index) return
    const lead = gap(track, a.place.distance, b.place.distance)
    const aside = b.place.offset - a.place.offset
    const overlap = width - Math.abs(aside)
    if (Math.abs(lead) >= length || overlap <= 0) return

    const side = aside < 0 ? -1 : 1
    const force = Math.abs(a.motion.slide - b.motion.slide) + Math.abs(a.motion.speed - b.motion.speed) * 0.25
    a.place.offset -= side * overlap / 2
    b.place.offset += side * overlap / 2
    const slide = a.motion.slide
    a.motion.slide = b.motion.slide - side * bump.apart
    b.motion.slide = slide + side * bump.apart
    const rammer = lead > 0 ? a : b
    rammer.motion.speed *= bump.keep
    // A craft that leans on another touches it on every tick. Only a real knock is news.
    if (force > 4) emit(new Bumped({ craft: a.pilot.craft, other: b.pilot.craft, force }))
  }))
}).pipe(racing)

const Rails = System.define("Rails", {
  phase: Phase.contacts,
  query: Query.make({ read: { pilot: Pilot }, write: { place: Place, motion: Motion, reactor: Reactor, hull: Hull } }),
  read: { circuit: Circuit },
  emits: [Struck]
}).make(({ rows, resources, dt, emit }) => {
  const track = trackOf(resources.circuit.course)
  const { hull: { width }, rail } = handling
  rows.forEach(({ pilot, place, motion, reactor, hull }) => {
    const room = sample(track, track.half, place.distance) - width / 2
    const side = place.offset < 0 ? -1 : 1
    if (Math.abs(place.offset) < room) {
      hull.scrape -= hull.scrape * Math.min(1, 6 * dt)
      return
    }
    const force = Math.max(0, motion.slide * side)
    if (Math.abs(hull.scrape) < 0.5) emit(new Struck({ craft: pilot.craft, force }))
    place.offset = side * room
    motion.slide = -side * force * rail.bounce
    motion.speed *= 1 - Math.min(rail.most, force * rail.slow)
    reactor.energy = Math.max(0, reactor.energy - force * rail.cost)
    hull.scrape = side
  })
}).pipe(racing)

const Strips = System.define("Strips", {
  phase: Phase.contacts,
  query: Query.make({ read: { pilot: Pilot, place: Place, before: Before }, write: { reactor: Reactor } }),
  read: { circuit: Circuit },
  emits: [Kicked]
}).make(({ rows, resources, dt, emit }) => {
  const track = trackOf(resources.circuit.course)
  const { chargers, pads } = track.course
  rows.forEach(({ pilot, place, before, reactor }) => {
    for (const pad of pads) {
      const at = track.distanceOf(pad.knot)
      const crossed = gap(track, before.distance, at) > 0 && gap(track, place.distance, at) <= 0
      if (!crossed || Math.abs(place.offset - pad.offset) > strips.pad / 2) continue
      reactor.kick = 1
      emit(new Kicked({ craft: pilot.craft }))
    }
    for (const { along, offset } of chargers) {
      const { from, to } = span(track, along)
      const over = gap(track, from, place.distance) >= 0 && gap(track, to, place.distance) <= 0
      if (over && Math.abs(place.offset - offset) < strips.charger / 2) {
        reactor.energy = Math.min(1, reactor.energy + handling.charger * dt)
      }
    }
  })
}).pipe(racing)

export const contact = System.group(Bump, Rails, Strips)
