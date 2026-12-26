import { Node, Session } from "arcadekit"
import { Effect, Option, Stream } from "effect"
import { force } from "../ride/contact.ts"
import {
  Advised, Bumped, Cleared, Crashed, Finished, Overtook, Passed, Warned,
  type Cause, type Face, type RideProps, type RideState
} from "../ride/contract.ts"
import { planOf } from "../ride/plans.ts"
import { RideGame } from "../ride/ride.ts"
import { bonus, early } from "../ride/score.ts"
import { courses } from "../road/courses.ts"
import { ask, Platform, type Cue, type CueOptions } from "./platform.ts"

export type Kind =
  | "close" | "between" | "overtook" | "rocks" | "works"
  | "bend" | "tuck" | "slide"
  | "wide" | "cut" | "edge" | "front" | "back" | "side" | "rock" | "rider"
/** These lines matter more than points, so no other line takes their place. */
const firm: ReadonlySet<Kind> = new Set([
  "bend", "tuck", "slide", "wide", "cut", "edge", "front", "back", "side", "rock", "rider"
])

/** One line over the ride, and the ticks it still has. */
interface Notice {
  readonly id: number
  readonly kind: Kind
  readonly points: number
  readonly left: number
}

/** Numbers nobody could read if they changed with every tick. `gap` is how many seconds the rival is ahead. */
interface Dial {
  readonly mph: number
  readonly points: number
  readonly gap: number
}

/** How a ride ended. */
export interface Result extends Omit<Finished, "_tag"> {
  /** Where the points came from: sliding, passes and cleared roads, the clock, and the rival. */
  readonly parts: { readonly slides: number; readonly passes: number; readonly clock: number; readonly rival: number }
}

export const mph = (v: number) => Math.round(v * 2.237)

function read(ride: RideState, dial: Dial): Dial {
  const metres = ride.rival.s - ride.player.s
  const behind = metres > 0 ? ride.player : ride.rival
  return {
    mph: ride.player.fallen ? dial.mph : mph(ride.player.v),
    points: Math.round(ride.slides) + ride.points,
    gap: metres / Math.max(8, behind.v)
  }
}

/** What threw a rider: a part of a car, or something else. */
export type Reason = Face | Exclude<Cause, "car">
export const reasonOf = ({ cause, met }: { readonly cause: Cause; readonly met?: { readonly face: Face } }): Reason =>
  cause === "car" ? (met?.face ?? "front") : cause

/** What to call a fall. At the edge of the road the rules also know why the wheels got there. */
function fall(crash: Crashed): Kind {
  const reason = reasonOf(crash)
  if (reason !== "edge") return reason
  return crash.advice === "fast" ? "wide" : crash.advice === "cut" ? "cut" : "edge"
}

/** One ride in the picture, with its words and its sounds. What it was opened with holds until it ends. */
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function* ({ paused, ...props }: RideProps & { readonly paused: Effect.Effect<boolean> }) {
    const { course, demo } = props
    const match = yield* Session.add("Ride", Session.local(RideGame, { props }), { frozen: paused })
    const ride = Effect.map(match.read(ride => ride.state), Option.getOrThrow)
    const notice = yield* Node.state<Notice | null>(null)
    const dial = yield* Node.state<Dial>({ mph: 0, points: 0, gap: 0 })
    const crashed = yield* Node.signal()
    const finished = yield* Node.signal<Result>()

    // A ride that only shows itself says nothing.
    const cue = (cue: Cue, options?: CueOptions) => demo ? Effect.void : ask(({ play }) => play(cue, options))
    const say = Effect.fnUntraced(function* (kind: Kind, points = 0) {
      const now = yield* notice.get
      if (demo || (now && firm.has(now.kind) && !firm.has(kind))) return
      yield* notice.set({ id: yield* Node.tick, kind, points, left: firm.has(kind) ? 120 : 80 })
    })
    const earned = Effect.flatMap(ride, ({ chain }) => cue("points", { chain }))

    yield* Node.connect(
      match.heard(Passed),
      Effect.fnUntraced(function* ({ points, side, between }) {
        const worth = Math.min(1, points / 400)
        yield* say(between ? "between" : "close", points)
        yield* cue("pass", { side, force: worth })
        yield* earned
        if (worth > 0.6) yield* cue("horn", { side })
      })
    )
    yield* Node.connect(match.heard(Overtook), ({ points }) =>
      Effect.andThen(say("overtook", points), cue("overtake"))
    )
    yield* Node.connect(match.heard(Cleared), ({ points, what }) => Effect.andThen(say(what, points), earned))
    yield* Node.connect(match.heard(Warned), () => Effect.andThen(say("bend"), cue("warning")))
    yield* Node.connect(match.heard(Advised), ({ what }) => say(what))
    yield* Node.connect(
      match.heard(Bumped),
      Effect.fnUntraced(function* ({ force: hard, by }) {
        // He is pushed away from whoever gave it.
        const side = -0.6 * (yield* ride).player.pushed
        yield* cue(by ? "dent" : "bump", { side, force: Math.min(1, hard / force.fall) })
      })
    )
    yield* Node.connect(
      match.heard(Crashed),
      Effect.fnUntraced(function* (crash) {
        yield* say(fall(crash))
        yield* Node.fork(
          Effect.flatMap(Platform, ({ body }) => Stream.runForEach(body, mph => dial.update(now => ({ ...now, mph }))))
        )
        yield* crashed.emit()
      })
    )
    yield* Node.connect(
      match.heard(Finished),
      Effect.fnUntraced(function* ({ _tag, ...told }) {
        const { slides: metres, overtook } = yield* ride
        const slides = Math.round(metres)
        const clock = early(planOf(courses[course]).par, told.time)
        const rival = (overtook ? bonus.overtaking : 0) + (told.won ? bonus.winning : 0)
        const parts = { slides, passes: told.points - slides - clock - rival, clock, rival }
        yield* finished.emit({ ...told, parts })
      })
    )
    yield* Node.process(
      Effect.gen(function* () {
        if (yield* paused) return
        yield* notice.update(now => (now && now.left > 1 ? { ...now, left: now.left - 1 } : null))
        const now = yield* ride
        if (now.ticks % 6 === 0) yield* dial.update(dial => read(now, dial))
      })
    )
    return {
      ...props, id: (yield* Node.self).node, match, ride, notice: notice.get, dial: dial.get, crashed, finished, hush: notice.set(null)
    }
  })
}) {}
