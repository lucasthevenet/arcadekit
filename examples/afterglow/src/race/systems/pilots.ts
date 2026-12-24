/** Who flies: people through their controls, and an autopilot for every other craft. Both only move the helm. */
import { Scalar } from "arcadekit/math"
import { Phase, Query, System } from "arcadekit/ecs"
import { Flight } from "../../controls.ts"
import { gap, sample, trackOf } from "../../track/index.ts"
import { Circuit, Helm, Motion, Pilot, Place, Reactor } from "../craft.ts"
import { handling } from "../handling.ts"

const Hands = System.define("Hands", {
  phase: Phase.decisions,
  query: Query.make({ read: { pilot: Pilot }, write: { helm: Helm } }),
  actions: Flight
}).make(({ rows, seats }) => {
  rows.forEach(({ pilot, helm }) => {
    const input = seats.find(({ slot }) => slot === pilot.seat)?.input
    if (input === undefined) return
    helm.steer = Scalar.clamp(input.Steer + Number(input.Starboard) - Number(input.Port), -1, 1)
    helm.throttle = 1
    helm.airbrake = Number(input.Airbrake)
    helm.burn = Number(input.Burn || (input.Port && input.Starboard))
  })
})

/** How far ahead an autopilot looks, in seconds of flight. */
const foresight = 0.55
/** How hard it goes for the line it wants: sideways metres per second for each metre it is off. */
const eagerness = 1.1
/** How much an autopilot gives or takes to stay near the people in the race, and the metres at which it does so fully. */
const leash = { pace: 0.05, metres: 700 }

const Autopilot = System.define("Autopilot", {
  phase: Phase.decisions,
  queries: {
    pilots: Query.make({ read: { pilot: Pilot, place: Place, motion: Motion, reactor: Reactor }, write: { helm: Helm } }),
    traffic: Query.make({ read: { place: Place } })
  },
  read: { circuit: Circuit }
}).make(({ queries, resources }) => {
  const track = trackOf(resources.circuit.course)
  let quarry: number | undefined
  queries.pilots.forEach(({ pilot, place }) => {
    if (pilot.seat >= 0) quarry = Math.max(quarry ?? place.distance, place.distance)
  })
  queries.pilots.forEach(({ entity, pilot, place, motion, reactor, helm }) => {
    if (pilot.seat >= 0) return
    const ahead = place.distance + motion.speed * foresight
    const bend = sample(track, track.bend, ahead)
    const room = sample(track, track.half, ahead) - handling.hull.width

    let aim = sample(track, track.line, ahead) + pilot.lane
    queries.traffic.forEach(other => {
      const lead = gap(track, place.distance, other.place.distance)
      if (other.entity === entity || lead <= 0 || lead > motion.speed * foresight * 0.6) return
      const aside = aim - other.place.offset
      const berth = handling.hull.width * 1.5
      if (Math.abs(aside) < berth) aim = other.place.offset + (aside < 0 ? -berth : berth)
    })

    const drift = bend * motion.speed * motion.speed * handling.drift
    const wanted = (Scalar.clamp(aim, -room, room) - place.offset) * eagerness + drift
    const straight = Math.abs(bend) < 1 / 500
    helm.steer = Scalar.clamp(wanted / handling.strafe, -1, 1)
    helm.airbrake = Math.abs(wanted) > handling.strafe * 1.1 ? 1 : 0
    const behind = quarry === undefined ? 0 : Scalar.clamp((quarry - place.distance) / leash.metres, -1, 1)
    helm.throttle = pilot.pace + behind * leash.pace
    // Light up with plenty in the reactor and keep going until a third is left, so a burn is worth its warm-up.
    helm.burn = Number(straight && reactor.energy > (helm.burn ? 0.34 : 0.72))
  })
})

export const pilots = System.group(Hands, Autopilot)
