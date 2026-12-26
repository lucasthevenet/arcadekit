import { Node } from "arcadekit"
import { Effect } from "effect"
import type { Course } from "../road/courses.ts"
import { collide, force, trips } from "./contact.ts"
import {
  Bumped, Crashed, moving, Ride, type Car, type Cause, type Moment, type Moved, type Rider, type Trip
} from "./contract.ts"
import { forget, meet, shoved } from "./crash.ts"
import { Player } from "./player.ts"
import { Rival } from "./rival.ts"
import { brink, fall } from "./skate.ts"
import { carBody, riderBody } from "./traffic.ts"
import { obstaclesOf } from "./works.ts"

/** What went wrong at the edge of the road. A bend taken too fast may let go only after its end. */
function adviceOf(course: Course, r: Rider, cause: Cause) {
  const bend = [0, 15, 30].map(back => course.road.curvature(r.s - back)).find(k => Math.abs(k) >= 0.003) ?? 0
  if (cause !== "edge" || bend === 0) return "none"
  return bend * r.u < 0 ? "fast" : "cut"
}

/** Seconds at the line, worked out between the two ticks around it. */
function arrive(course: Course, before: Rider, now: Rider, { from, dt }: Moment): Rider {
  if (now.s < course.finish) return now
  return { ...now, finished: from + (dt * (course.finish - before.s)) / (now.s - before.s) }
}

interface End {
  readonly rider: Rider
  /** The cars he touched, those that stop because he fell against them, and how hard each fresh knock was. */
  readonly touched: ReadonlySet<number>
  readonly struck: ReadonlySet<number>
  readonly knocks: readonly number[]
}

/** Where a rider ends a tick after he has met the cars, a stone, the other rider and the edge of the road. */
function settle(
  course: Course, now: Moment, cars: readonly { readonly car: Car; readonly was: Car }[], before: Rider,
  { rider: moving, blow: stone }: { readonly rider: Rider; readonly blow: Trip | null }, other: Rider, down: boolean
): End {
  const touched = new Set<number>()
  const knocks: number[] = []
  const ended = (rider: Rider, struck: readonly Car[] = []): End =>
    ({ rider, touched, knocks, struck: new Set(struck.map(car => car.id)) })

  if (moving.fallen || moving.finished !== null) {
    const { rider, by } = shoved(moving, cars.map(({ car }) => car))
    return ended(rider, rider.fallen ? by : [])
  }
  let r = moving
  for (const { car, was } of cars) {
    const blow = meet(before, r, was, car, now.dt)
    if (!blow) continue
    touched.add(car.id)
    if (blow.rider.fallen) return ended(blow.rider, [car])
    if (blow.fresh) knocks.push(blow.hard * force.fall)
    r = blow.rider
  }
  if (stone) return ended(fall({ ...r, vu: r.vu + stone.aside }, "rock", { left: Math.min(stone.left, r.v) }))
  if (down || trips(r, other)) return ended(fall(r, "rider"))
  if (Math.abs(r.u) > brink) return ended(fall(r, "edge"))
  return ended(arrive(course, before, r, now))
}

/** The player against Remy. Both decide on what they see, move at the same moment, and only then meet each other. */
export class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.fnUntraced(function* (start: { readonly player: Rider; readonly rival: Rider }) {
    const player = yield* Player.add("Player", start.player)
    const rival = yield* Rival.add("Remy", start.rival)
    const moved = yield* Node.signal<Moved>()

    yield* moving(Effect.fnUntraced(function* (now) {
      const { course, ...ride } = yield* Ride
      const was = { player: yield* player.rider, rival: yield* rival.rider }
      const cars = yield* ride.cars
      const hazards = [
        ...obstaclesOf(yield* ride.event, yield* ride.props),
        ...cars.map(({ car: { s, u, v, direction } }) => ({
          s, u, v: v * direction, half: carBody.wide + riderBody.wide + 0.3, long: carBody.long + 0.5
        }))
      ]
      const contact = collide(
        forget(yield* player.move(hazards, was.rival, now)), forget(yield* rival.move(hazards, was.player, now))
      )
      // Nobody is brought down from behind by the rival.
      const down = contact.hard >= force.fall && was.rival.s >= was.player.s
      if (contact.hard > force.brush && was.player.sway < 0.4) {
        yield* Node.announce(new Bumped({ force: contact.hard }))
      }

      const mine = settle(course, now, cars, was.player, yield* ride.strike(contact.a, was.player), was.rival, down)
      const his = settle(course, now, cars, was.rival, yield* ride.strike(contact.b, was.rival), was.player, down)
      yield* player.place(mine.rider)
      yield* rival.place(his.rider)
      yield* ride.mark("passed", mine.touched)
      yield* ride.mark("struck", new Set([...mine.struck, ...his.struck]))

      for (const knock of mine.knocks) yield* Node.announce(new Bumped({ force: knock, by: "car" }))
      const { fallen } = mine.rider
      if (fallen && !was.player.fallen) {
        const { cause, met } = fallen
        const how = met && { met: { face: met.face, speed: met.speed } }
        yield* Node.announce(new Crashed({ cause, advice: adviceOf(course, mine.rider, cause), ...how }))
      }
      yield* moved.emit({ was, scraped: mine.touched.size > 0 })
    }))
    return { player: player.rider, rival: rival.rider, glass: player.glass, moved }
  })
}) {}
