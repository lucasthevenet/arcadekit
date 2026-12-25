import { clamp, mix, smooth, type Road } from "../road/road.ts"
import type { Car, Event, Meeting, Rider } from "./contract.ts"
import type { Obstacle } from "./pilot.ts"
import type { RidePlan } from "./plans.ts"

/** The middle of either lane. */
export const laneOf = (direction: number) => 1.88 * direction
/** Half of a car, and half of a rider beside it. */
export const carBody = { long: 2.15, wide: 0.88 }
export const riderBody = { long: 0.35, wide: 0.25 }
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

/** Let cars in while they are still out of sight. A full road keeps the next one waiting. */
export function enter(cars: readonly Car[], ahead: readonly Meeting[], player: Rider, opening = false) {
  const inside = [...cars]
  const waiting = ahead.filter(meeting => {
    const s = placeOf(meeting, player)
    const { direction, cruise } = meeting
    if (inside.length >= most || s - player.s > (direction < 0 || cruise === 0 ? sight.up : sight.down)) return true
    if (!opening && s - player.s < 60) return false
    inside.push({ ...meeting, s, u: laneOf(direction), v: cruise, brake: 0, passed: false })
    return false
  })
  return { cars: inside, ahead: waiting }
}

/** Drive on by one tick, faster or slower as the meeting asks, and brake for whoever is in the way. */
export function drive(road: Road, car: Car, player: Rider, others: readonly Obstacle[], dt: number): Car {
  if (car.cruise === 0) return car
  const mine = (car.meet - car.s) * car.direction
  const theirs = car.meet - player.s
  const wish = mine > 4 && theirs > 4
    ? clamp((mine * expected(player, theirs)) / theirs, 0.6 * car.cruise, 1.35 * car.cruise)
    : car.cruise
  let speed = Math.min(wish, Math.sqrt(4.5 / Math.max(0.004, Math.abs(road.curvature(car.s + car.direction * 8)))))
  let urgent = false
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
  const v = Math.max(0, car.v + clamp(speed - car.v, -(urgent ? 8 : 4) * dt, 2.6 * dt))
  const slowing = Math.max(0, (car.v - v) / dt)
  const brake = car.brake + (slowing - car.brake) * Math.min(1, 9 * dt)
  return { ...car, v, s: car.s + v * car.direction * dt, brake }
}

export const stays = (car: Car, player: Rider) => car.s > player.s - behind && car.s > 2

export const touches = (car: Car, r: Rider) =>
  Math.abs(car.s - r.s) < carBody.long + riderBody.long && Math.abs(car.u - r.u) < carBody.wide + riderBody.wide
