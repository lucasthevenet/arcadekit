/** How a craft moves. All of it happens on the road, in two numbers, and the road takes care of the third dimension. */
import { Phase, Query, System } from "arcadekit/ecs"
import { sample, trackOf } from "../../track/index.ts"
import { Before, Circuit, Helm, Motion, Place, racing, Reactor } from "../craft.ts"
import { handling } from "../handling.ts"

const Remember = System.define("Remember", {
  phase: Phase.input,
  query: Query.make({ read: { place: Place }, write: { before: Before } })
}).make(({ rows }) => {
  rows.forEach(({ place, before }) => {
    before.distance = place.distance
    before.offset = place.offset
  })
})

const Thrust = System.define("Thrust", {
  phase: Phase.motion,
  query: Query.make({ read: { helm: Helm, reactor: Reactor }, write: { motion: Motion } })
}).make(({ rows, dt }) => {
  const { airbrake, burn, cruise, drag, kick, spent, thrust, wake } = handling
  rows.forEach(({ helm, reactor, motion }) => {
    const help = 1 + reactor.heat * burn.speed + reactor.kick * kick.speed + reactor.draft * wake.speed
    const wanted = cruise * helm.throttle * help * (reactor.spent ? spent.speed : 1) * (1 - helm.airbrake * airbrake.slow)
    motion.speed += (wanted - motion.speed) * (wanted > motion.speed ? thrust * help : drag) * dt
  })
}).pipe(racing)

const Glide = System.define("Glide", {
  phase: Phase.motion,
  query: Query.make({ read: { helm: Helm }, write: { motion: Motion, place: Place } }),
  read: { circuit: Circuit }
}).make(({ rows, resources, dt }) => {
  const track = trackOf(resources.circuit.course)
  const { airbrake, cruise, drift, grip, strafe } = handling
  rows.forEach(({ helm, motion, place }) => {
    const bend = sample(track, track.bend, place.distance)
    // Steering needs speed, so a craft cannot slide sideways from a standstill.
    const authority = Math.min(1, motion.speed / (cruise * 0.4))
    const steer = helm.steer * strafe * (1 + helm.airbrake * (airbrake.turn - 1)) * authority
    motion.slide += (steer - bend * motion.speed * motion.speed * drift - motion.slide) * grip * dt
    place.offset += motion.slide * dt
    // The inside of a corner is the shorter way around it.
    place.distance += motion.speed / (1 - bend * place.offset) * dt
  })
}).pipe(racing)

export const flight = [Remember, ...System.group(Thrust, Glide)]
