import { Gpu } from "@arcadekit/gpu"
import { Renderer } from "arcadekit/browser"
import { Effect, Exit, Scope } from "effect"
import type { Course } from "../road/courses.ts"
import { engine, type Engine } from "./engine.ts"
import type { world } from "./given.ts"
import { pixels } from "./pixels.ts"

/** A course that is ready to be drawn. */
export interface Stage {
  readonly engine: Engine
  readonly loaded: Gpu.Loaded<typeof world>
}
interface Held extends Stage {
  readonly close: Effect.Effect<void>
}

const unavailable = (cause: unknown) => new Renderer.Unavailable({ backend: "gpu", cause })
/** Draw no more pixels than a full HD picture has, whatever the size of the window. */
const budget = 1920 * 1080

/**
 * The picture of a ride.
 *
 * A course is a few hundred megabytes of land, shade and pictures, so the game loads it ahead of the ride. The old course
 * stays until the first ride on the new one is in the picture.
 */
export const makeWorld = Effect.gen(function* () {
  let current: Held | undefined
  let waiting: Held | undefined
  let share = 0
  const quality = pixels({ scales: [0.6, 0.7, 0.8, 0.9, 1], slow: 22.5, smooth: 18 })
  const { layer, load: compile } = Gpu.configure({
    resolution: () => {
      const full = innerWidth * innerHeight * devicePixelRatio ** 2
      return Math.min(1, 2 / devicePixelRatio, Math.sqrt(budget / full)) * quality.resolution()
    }
  })
  const scope = yield* Effect.scope

  const drop = (held: Held | undefined) => held?.close ?? Effect.void

  function load(course: Course): Effect.Effect<void, Renderer.Unavailable> {
    return Effect.gen(function* () {
      if ((waiting ?? current)?.engine.course === course) return
      share = 0
      yield* drop(waiting)
      waiting = undefined
      if (current?.engine.course === course) return
      const own = yield* Scope.fork(scope)
      const close = Scope.close(own, Exit.void)
      waiting = yield* Effect.gen(function* () {
        const made = yield* Effect.tryPromise({
          try: signal =>
            engine(course, done => {
              // Nobody waits for this course any more, so its next step need not be made.
              signal.throwIfAborted()
              share = done
            }),
          catch: unavailable
        })
        return { engine: made, loaded: yield* Scope.provide(compile(made.picture), own), close }
      }).pipe(Effect.onError(() => close))
    })
  }

  /** What draws this course, once a ride on it is there. The course before it is let go. */
  const stage = (course: Course): Effect.Effect<Stage | undefined> =>
    Effect.gen(function* () {
      if (waiting?.engine.course === course) {
        const old = current
        current = waiting
        waiting = undefined
        yield* drop(old)
      }
      return current?.engine.course === course ? current : undefined
    })

  /** Who has fallen in the last picture, and how his body does. */
  const fallen = () => current?.engine.fallen() ?? { player: null, rival: null }
  return { layer, load, stage, quality, fallen, progress: () => share }
})
export type World = Effect.Success<typeof makeWorld>
