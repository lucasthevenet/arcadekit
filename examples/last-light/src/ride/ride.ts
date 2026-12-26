import { Node } from "arcadekit"
import { Effect, Random } from "effect"
import { courses, type CourseId } from "../road/courses.ts"
import { random } from "../world/noise.ts"
import {
  Advised, Bumped, Cleared, Crashed, Finished, Overtook, Passed, Ride, RideProps, Warned,
  type Car, type Meeting, type Moment, type Rider
} from "./contract.ts"
import { Coach } from "./coach.ts"
import { Skater } from "./controls.ts"
import { Duel } from "./duel.ts"
import { planOf } from "./plans.ts"
import { skater, study } from "./rival.ts"
import { Score } from "./score.ts"
import { draw, enter, Traffic } from "./traffic.ts"
import { prepare, Works, type Scene } from "./works.ts"

/** Ticks a fall is shown before the picture stands still. */
export const watched = 276
/** How fast the world still moves once the line is well behind. */
export const slowWorld = 0.24

/** Everybody and everything on the road when a ride begins. */
export interface Start extends Scene {
  readonly player: Rider
  readonly rival: Rider
  readonly cars: readonly Car[]
  readonly ahead: readonly Meeting[]
}

/** What waits on this road. `roll` is the chance of the session, and the number of the ride picks from it. */
export function begin(id: CourseId, number: number, roll: number): Start {
  const course = courses[id]
  const plan = planOf(course)
  const { start } = plan
  // The timetable takes a moment, so it is made before the first picture and not during the ride.
  study(course)
  const dice = random(Math.floor(roll * 4294967296) ^ Math.imul(number, 0x9e3779b1))
  const drawn = draw(plan, number, dice)
  const scene = prepare(course, drawn.event, dice)
  const player = skater(course.start, start.player, start.speed)
  const { entering, ahead } = enter(0, drawn.cars.map((car, id) => ({ id, ...car })), player, true)
  return { ...scene, player, rival: skater(course.start + start.gap, start.rival, start.speed), cars: entering, ahead }
}

/**
 * The road with everybody on it. Its children move in the order they are added: the drivers and the skaters decide on
 * where the others were, and the score counts what came of it.
 */
export const road = Effect.fnUntraced(function* ({ course: id, goal, demo, beginner }: RideProps, start: Start) {
  const course = courses[id]
  const moment = yield* Node.state<Moment>({ ticks: 0, from: 0, dt: 0, pace: 1 })
  const { event, props, strike, clear } = yield* Works.add("Works", start)
  const { cars, mark } = yield* Traffic.add("Traffic", start)
  const { player, rival, glass, moved } = yield* Duel.add("Duel", start)
  const { tally } = yield* Score.add("Score", { topSpeed: planOf(course).start.speed })
  yield* Coach.add("Coach")

  yield* Node.process(Effect.gen(function* () {
    const { ticks, dt, ...before } = yield* moment.get
    const from = before.from + dt
    const { fallen, finished } = yield* player
    if (fallen && fallen.ticks >= watched) return yield* moment.set({ ticks, from, dt: 0, pace: 0 })
    const slower = before.pace - slowWorld < 0.002 ? slowWorld : before.pace + (slowWorld - before.pace) * 0.055
    const pace = finished === null ? 1 : slower
    yield* moment.set({ ticks: ticks + 1, from, dt: (yield* Node.delta) * pace, pace })
  }))

  const state = Effect.gen(function* () {
    const { ticks, from, dt, pace } = yield* moment.get
    const { linked: _, ...told } = yield* tally
    return {
      ...told, ticks, pace, clock: from + dt, player: yield* player, rival: yield* rival,
      cars: (yield* cars).map(({ car }) => car), props: yield* props, event: yield* event, glass: yield* glass
    }
  })
  return {
    course, goal, demo, beginner, moment: moment.get, player, rival, moved, event, props, strike, clear, cars, mark, tally,
    state
  }
})

const Solo = Node.implement(Ride, {
  props: RideProps,
  make: Effect.fnUntraced(function* (props: RideProps) {
    return yield* road(props, begin(props.course, props.number, yield* Random.next))
  })
})

export const rules = {
  input: [Skater],
  emits: [Passed, Overtook, Cleared, Warned, Advised, Bumped, Crashed, Finished]
} as const
export const RideGame = Node.simulation(Solo, rules)
