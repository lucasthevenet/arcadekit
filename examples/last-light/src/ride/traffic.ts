import { Node } from "arcadekit"
import { Effect } from "effect"
import { clamp, mix, smooth, type Road } from "../road/road.ts"
import { body } from "./contact.ts"
import { moving, Ride, type Car, type Event, type Meeting, type Rider } from "./contract.ts"
import type { Obstacle } from "./pilot.ts"
import type { RidePlan } from "./plans.ts"
import { brink, drift, restOf } from "./skate.ts"

/** The middle of either lane. */
export const laneOf = (direction: number) => 1.88 * direction
/** Half of a car with its bumpers, and half of a rider with his board. */
export const carBody = { long: 2.3, wide: 0.88 }
export const riderBody = { long: 0.55, wide: 0.25 }
const paints = 6
const most = 3
/** Cars enter the road this far away or before the ride begins, and leave it this far behind. */
const sight = { up: 235, down: 165 }
const behind = 48

export type EventKind = Event["kind"]
export interface Drawn {
  readonly cars: readonly Omit<Meeting, "id">[]
  readonly event: { readonly kind: EventKind; readonly start: number; readonly end: number } | null
}

const pick = <T>(list: readonly T[], random: () => number) => list[Math.floor(random() * list.length)]!

/** What happens on ride `number`: one event in turn, and cars at places that are far enough from it and each other. */
export function draw(plan: RidePlan, number: number, random: () => number): Drawn {
  const paint = () => Math.floor(random() * paints)
  if (number <= 1) {
    const cars = plan.first.map(({ at, way, cruise }) => ({
      meet: at, direction: way === "up" ? (-1 as const) : (1 as const), cruise, paint: paint()
    }))
    return { cars, event: null }
  }

  const turn = number % 3
  const cars: Omit<Meeting, "id">[] = []
  let event: Drawn["event"] = null
  if (turn === 2) {
    const at = pick(plan.rocks, random)
    event = { kind: "rocks", start: at - 8, end: at + 8 }
  } else if (turn === 0) {
    const start = pick(plan.works, random)
    event = { kind: "works", start, end: start + 44 }
    cars.push({ meet: start + 26, direction: 1, cruise: 0, paint: paint() })
  } else {
    // Somebody who enjoys the view, on a stretch where he can be passed.
    const at = pick(plan.spots.filter(spot => spot.ways.length > 1), random).at
    cars.push({ meet: at, direction: 1, cruise: 7 + 2 * random(), paint: paint() })
  }

  const wanted = 4 + Math.floor(random() * 3)
  const left = [...plan.spots]
  while (left.length > 0 && cars.length < wanted) {
    const spot = left.splice(Math.floor(random() * left.length), 1)[0]!
    const meet = spot.at + (random() - 0.5) * 22
    const near = (at: number, room: number) => Math.abs(meet - at) < room
    if (cars.some(car => near(car.meet, 85))) continue
    if (event && meet > event.start - 85 && meet < event.end + 70) continue
    const both = spot.ways.length > 1
    const down = both && random() < 0.5
    if (!down || random() < 0.4) cars.push({ meet, direction: -1, cruise: 13 + 3 * random(), paint: paint() })
    if (down) cars.push({ meet, direction: 1, cruise: 10.5 + 2.5 * random(), paint: paint() })
  }
  return { cars: cars.sort((a, b) => a.meet - b.meet), event }
}

/** The speed the player will have on the way to a place: the usual one if it is far, the present one if it is near. */
const expected = (player: Rider, metres: number) => mix(Math.max(player.v, 8), 20, smooth(40, 170, metres))

/** Where a car has to be now to reach its meeting together with the player. */
function placeOf({ meet, direction, cruise }: Meeting, player: Rider) {
  const metres = meet - player.s
  return meet - (direction * cruise * metres) / expected(player, metres)
}

/** Who comes in now, while still out of sight. A road with enough cars `inside` keeps the next one waiting. */
export function enter(inside: number, ahead: readonly Meeting[], player: Rider, opening = false) {
  const entering: Car[] = []
  const waiting = ahead.filter(meeting => {
    const s = placeOf(meeting, player)
    const { direction, cruise } = meeting
    const far = s - player.s > (direction < 0 || cruise === 0 ? sight.up : sight.down)
    if (inside + entering.length >= most || far) return true
    if (!opening && s - player.s < 60) return false
    entering.push({ ...meeting, s, u: laneOf(direction), v: cruise, brake: 0, passed: false, struck: false })
    return false
  })
  return { entering, ahead: waiting }
}

/**
 * What the driver of a car sees of a rider. Nobody drives past somebody who fell, on either side of the road, and who
 * comes the other way may still slide a long way.
 */
function hindrance(r: Rider, car: Car): Obstacle {
  if (!r.fallen) return { ...body(r), half: 1.3 }
  const meets = car.direction < 0 && car.s > r.s
  return { s: meets ? restOf(r) : r.s, u: r.u, v: meets ? 0 : drift(r), half: 2 * brink, long: 2 }
}

/** Drive on by one tick, faster or slower as the meeting asks, and brake for whoever is in the way. */
function drive(road: Road, car: Car, player: Rider, others: readonly Obstacle[], dt: number): Car {
  if (car.cruise === 0) return car
  const mine = (car.meet - car.s) * car.direction
  const theirs = car.meet - player.s
  const wish = mine > 4 && theirs > 4
    ? clamp((mine * expected(player, theirs)) / theirs, 0.6 * car.cruise, 1.35 * car.cruise)
    : car.cruise
  const bend = Math.sqrt(4.5 / Math.max(0.004, Math.abs(road.curvature(car.s + car.direction * 8))))
  let speed = car.struck ? 0 : Math.min(wish, bend)
  let urgent = car.struck
  for (const other of others) {
    const gap = (other.s - car.s) * car.direction - carBody.long - other.long
    if (gap < -carBody.long || Math.abs(other.u - car.u) > other.half) continue
    const away = Math.max(0, other.v * car.direction)
    const safe = Math.sqrt(away * away + 2 * 5.5 * Math.max(0, gap - 2.5))
    if (safe < speed) {
      speed = safe
      urgent = true
    }
  }
  const v = Math.max(0, car.v + clamp(speed - car.v, -(urgent ? 9 : 4) * dt, 2.6 * dt))
  const slowing = Math.max(0, (car.v - v) / dt)
  const brake = car.brake + (slowing - car.brake) * Math.min(1, 9 * dt)
  return { ...car, v, s: car.s + v * car.direction * dt, brake }
}

const stays = (car: Car, player: Rider) => car.s > player.s - behind && car.s > 2

/** A car and whoever drives it. */
export class Driver extends Node.Service<Driver>()("Driver", {
  make: Effect.fnUntraced(function* (start: Car) {
    const state = yield* Node.state({ car: start, was: start })
    return {
      state: state.get,
      drive: (car: Car) => state.update(({ car: was }) => ({ car, was })),
      mark: (what: "passed" | "struck") => state.update(({ car, was }) => ({ car: { ...car, [what]: true }, was }))
    }
  })
}) {}

/** The cars of a ride: those on the road, and those that have yet to come, nearest first. */
export class Traffic extends Node.Service<Traffic>()("Traffic", {
  make: Effect.fnUntraced(function* (start: { readonly cars: readonly Car[]; readonly ahead: readonly Meeting[] }) {
    const ahead = yield* Node.state(start.ahead)
    const drivers = yield* Node.group("Drivers", Driver)
    yield* Effect.forEach(start.cars, car => drivers.spawn(car), { discard: true })
    const cars = Effect.flatMap(drivers.all, all => Effect.forEach(all, driver => driver.state))

    yield* moving(Effect.fnUntraced(function* ({ dt }) {
      const { course, ...ride } = yield* Ride
      const [player, rival, event] = [yield* ride.player, yield* ride.rival, yield* ride.event]
      const next = enter((yield* drivers.all).length, yield* ahead.get, player)
      yield* ahead.set(next.ahead)
      yield* Effect.forEach(next.entering, car => drivers.spawn(car), { discard: true })

      // Every driver looks before the first of them moves.
      const seen = (yield* cars).map(({ car }) => car)
      const closed: Obstacle[] = event?.kind === "works" ? [{ s: event.start, u: 1.88, v: 0, half: 1.4, long: 0 }] : []
      const left = new Set<number>()
      for (const driver of yield* drivers.all) {
        const { car } = yield* driver.state
        const others = seen.filter(c => c.id !== car.id && c.direction === car.direction)
          .map(c => ({ s: c.s, u: c.u, v: c.v * c.direction, half: 1.2, long: carBody.long }))
        const riders = [hindrance(player, car), hindrance(rival, car)]
        const moved = drive(
          course.road, car, player, [...others, ...riders, ...(car.direction > 0 ? closed : [])], dt
        )
        yield* driver.drive(moved)
        if (!stays(moved, player)) left.add(car.id)
      }
      yield* drivers.free(({ id }) => left.has(id))
    }))
    return {
      cars,
      mark: Effect.fnUntraced(function* (what: "passed" | "struck", which: ReadonlySet<number>) {
        for (const driver of yield* drivers.all) if (which.has((yield* driver.state).car.id)) yield* driver.mark(what)
      })
    }
  })
}) {}
