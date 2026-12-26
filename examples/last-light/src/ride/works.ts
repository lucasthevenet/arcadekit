import { Node } from "arcadekit"
import { Effect } from "effect"
import type { Course } from "../road/courses.ts"
import { clamp, crown, halfWidth, mix } from "../road/road.ts"
import { moving, Ride, type Event, type Prop, type Rider, type Trip } from "./contract.ts"
import type { Obstacle } from "./pilot.ts"
import type { Drawn } from "./traffic.ts"

type Land = (s: number, u: number) => number

/** Stones smaller than this only rattle under the wheels. */
const pebble = 0.125
const coneHeight = 0.72
/** Seconds between the last stone coming to rest and the player arriving. */
const respite = 1.3

// Hills are drawn with powers and exponentials, which may differ in the last digit from one browser to the next.
// Rounding them to a few millimetres keeps the stones the same everywhere.
const landOf = ({ profile }: Course): Land => (s, u) =>
  Math.abs(u) <= halfWidth ? crown(u) : Math.round(profile(s, u) * 256) / 256

/** Move a stone or a cone that is not at rest: it flies, bounces, rolls and stops. */
function roll(land: Land, p: Prop, dt: number): Prop {
  const s = p.s + p.vs * dt
  const u = p.u + p.vu * dt
  let { vs, vu } = p
  let vy = p.vy - 9.81 * dt
  let y = p.y + vy * dt
  const cone = p.kind === "cone"
  const floor = land(s, u) + p.size * (cone ? 0.2 : 0.88)
  const speed = Math.sqrt(vs * vs + vu * vu)
  // A cone tumbles once and ends up on its side.
  const spin = cone ? p.spin + (7.854 - p.spin) * Math.min(1, 3.2 * dt) : p.spin + (speed / p.size) * dt
  if (y > floor) return { ...p, s, u, y, vs, vu, vy, spin }

  y = floor
  const slope = Math.abs(u) <= halfWidth ? 0 : clamp((land(s, u + 0.4) - land(s, u - 0.4)) / 0.8, -1.4, 1.4)
  const impact = vy - slope * vu
  vy = slope * vu - (impact < -0.8 ? 0.32 * impact : 0)
  vu -= 9.81 * slope * dt * 0.75
  const held = (cone ? 7 : 3.2) * dt + (impact < -0.8 ? 0.1 * speed : 0)
  const left = Math.max(0, 1 - held / Math.max(speed, 1e-6))
  vs *= left
  vu *= left
  const resting = Math.abs(slope) < 0.4 && Math.abs(impact) < 0.8 && vs * vs + vu * vu < 0.02
  return resting ? { ...p, s, u, y, vs: 0, vu: 0, vy: 0, spin, resting } : { ...p, s, u, y, vs, vu, vy, spin }
}

/** Room for a rider on either side of the middle of the way through. */
const free = 1.1

/** Stones that wait on the hill beside `at`, thrown so that all of them lie still in time and leave a way through. */
function stones(land: Land, at: number, random: () => number) {
  const between = (a: number, b: number) => mix(a, b, random())
  // The way through is beside the pile or in the middle of the road.
  const way = random() < 0.6 ? -2.3 : -0.4
  const sizes = [between(0.42, 0.52), ...Array.from({ length: 5 }, () => between(0.18, 0.32)),
    ...Array.from({ length: 6 }, () => between(0.05, 0.1))]
  const props: Prop[] = []
  let ticks = 0
  for (const size of sizes) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const s = at + between(-5, 5)
      const u = between(8.5, 12)
      const start: Prop = {
        id: props.length, kind: "stone", s, u, y: land(s, u) + size, vs: between(-0.6, 1.6), vu: -between(4, 9),
        vy: between(0.5, 2.5), size, spin: between(0, 6), resting: false
      }
      let p = start
      let time = 0
      while (!p.resting && time < 300) {
        p = roll(land, p, 1 / 60)
        time++
      }
      const room = Math.abs(p.u - way) - 0.85 * size - 0.17
      if (!p.resting || Math.abs(p.u) > 3.1 || Math.abs(p.s - at) > 8 || (size > pebble && room < free)) continue
      props.push({ ...start, resting: true })
      ticks = Math.max(ticks, time)
      break
    }
  }
  return { props, way, lead: ticks / 60 }
}

/** A slanted row closes the right lane, and a straight one keeps it closed. */
function cones(start: number, end: number): readonly Prop[] {
  const places: (readonly [number, number])[] = []
  for (let i = 0; i < 6; i++) places.push([start + i * 3, mix(3.4, 0.75, i / 5)])
  for (let s = start + 20; s < end; s += 5) places.push([s, 0.75])
  return places.map(([s, u], id) => ({
    id, kind: "cone", s, u, y: crown(u) + coneHeight / 2, vs: 0, vu: 0, vy: 0, size: coneHeight, spin: 0, resting: true
  }))
}

export interface Scene {
  readonly event: Event | null
  readonly props: readonly Prop[]
}

/** Set the scene of an event before the ride begins. */
export function prepare(course: Course, event: Drawn["event"], random: () => number): Scene {
  if (!event) return { event, props: [] }
  switch (event.kind) {
    case "rocks": {
      const { props, way, lead } = stones(landOf(course), (event.start + event.end) / 2, random)
      return { event: { ...event, way, lead, stage: "waiting" }, props }
    }
    case "works":
      return { event: { ...event, way: -1.4, lead: 0, stage: "waiting" }, props: cones(event.start, event.end) }
    default:
      return event.kind satisfies never
  }
}

/** The hill lets go when the first rider would arrive a moment after the last stone has come to rest. */
function begins({ kind, stage, start, lead }: Event, riders: readonly Rider[]) {
  return kind === "rocks" && stage === "waiting" &&
    riders.some(r => start - r.s < (lead + respite) * Math.max(r.v, 19))
}

function tidy(course: Course, props: readonly Prop[], begun: boolean, dt: number): readonly Prop[] {
  if (!begun && props.every(p => p.resting)) return props
  const land = landOf(course)
  return props.map(p => (begun ? roll(land, { ...p, resting: false }, dt) : p.resting ? p : roll(land, p, dt)))
}

/** Ride through whatever lies on the road. Cones fly, pebbles rattle, and a stone ends the ride. */
function strike(props: readonly Prop[], r: Rider, before: Rider) {
  let blow = null as Trip | null
  // Whoever stands flies on over it. It holds more of one who is folded down or slides.
  const low = Math.max(r.tuck, r.slide)
  let v = r.v
  const next = props.map(p => {
    const [ds, du] = [p.s - r.s, p.u - r.u]
    if (p.kind === "cone") {
      if (Math.abs(ds) > 0.5 || Math.abs(du) > 0.32 || p.spin > 0) return p
      v = Math.max(Math.min(v, 5), v - 2.2)
      const side = du < 0 ? -1 : 1
      return { ...p, vs: 0.6 * r.v, vu: 2.4 * side + r.vu, vy: 2.4, spin: 0.01, resting: false }
    }
    if (Math.abs(du) > 0.17 + 0.85 * p.size || p.y > 1.2) return p
    if (p.size > pebble) {
      const left = 24 - 19 * p.size - 5 * low
      if (Math.abs(ds) < 0.4 + 0.8 * p.size && left < (blow?.left ?? Infinity)) {
        // His body is beside his wheels when he leans, and flies off to the other side of where the stone met it.
        blow = { left, aside: -8 * (du - 0.7 * r.lean) }
      }
    } else if (before.s < p.s && r.s >= p.s) v *= 0.98
    return p
  })
  return { props: next, rider: v === r.v ? r : { ...r, v }, blow }
}

/** What an autopilot steers around. It knows where the stones will leave a way before they have stopped. */
export function obstaclesOf(event: Event | null, props: readonly Prop[]): readonly Obstacle[] {
  if (!event) return []
  if (event.kind === "works") {
    return props.filter(p => p.spin === 0).map(p => ({ s: p.s, u: p.u, v: 0, half: 0.62, long: 0.7 }))
  }
  if (event.stage === "waiting") return []
  const [s, long] = [(event.start + event.end) / 2, (event.end - event.start) / 2 + 1]
  return [-1, 1].map(side => ({ s, u: event.way + side * (free + 4.9), v: 0, half: 5, long }))
}

/** What lies on the road or is about to: stones from the hill, or the cones around roadworks. */
export class Works extends Node.Service<Works>()("Works", {
  make: Effect.fnUntraced(function* (scene: Scene) {
    const event = yield* Node.state(scene.event)
    const props = yield* Node.state(scene.props)
    yield* moving(Effect.fnUntraced(function* ({ dt }) {
      const ride = yield* Ride
      const now = yield* event.get
      const begun = now !== null && begins(now, [yield* ride.player, yield* ride.rival])
      if (begun) yield* event.set({ ...now, stage: "begun" })
      yield* props.update(all => tidy(ride.course, all, begun, dt))
    }))
    return {
      event: event.get,
      props: props.get,
      strike: Effect.fnUntraced(function* (rider: Rider, before: Rider) {
        const { props: left, ...struck } = strike(yield* props.get, rider, before)
        yield* props.set(left)
        return struck
      }),
      clear: event.update(now => now && { ...now, stage: "cleared" })
    }
  })
}) {}
