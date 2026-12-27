/**
 * Coral Loop: one asset bundle feeding a game and the nodes that draw it.
 *
 * A tick is synchronous, so a game never waits for a loader. The garage is on the page: it acquires the course, then
 * opens the sprint and hands the course over as props. The car texture is the picture's business, not the game's, so the
 * node of the page that draws the car loads it, and gives it back when it ends.
 */
import { Effect, Schema } from "effect"
import { Input, Node } from "arcadekit"
import { Asset, Manifest } from "arcadekit/assets"

export const Course = Schema.Struct({
  name: Schema.String, start: Schema.Int, finish: Schema.Int, speed: Schema.Int
})

// Inline sources keep the example runnable offline. A deployed game can use HTTPS URLs.
const track = JSON.stringify({ name: "Coral Loop", start: 12, speed: 2, finish: 420 })
const car = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABgAAAAQCAYAAAAMJL+VAAABRUlEQVR4AaySu0oDQRSGz45E3CZFCFhoYUAsbBTMM9iK4DN4bX2HNLZqqYWNoIWtz7AWNilEiIUWQrAIwgopRr7AWWYmAxPILnx7bv+cf9ldI861tLJjYzgSL41p6bkiz4BBZ7MrCnUK1RJjWoMjxIZ19Mxod22yxxZHtnzqSr8nFdTALAYz1b+uDid7wlv1isaXQ4mR7xXS6rWmoA96hsU8bPn+ILYcWGqoDChicOi7+SYKmp+7Q2EReYqkQWpBOB+fngto3zNonLUlRIVuPPldEKAX6rVmBp4BjbrxDPSDuTFl6GrdXM95BtqcJzauLgR0R9Kg+fwhy6ONCg7eH1/L7fY+aZKkQfib6u9KH1wHHiZfP5As72TaNzQpFm8eM/Ktz7Yo1MAsBjPVEtkTYv6+XjIIB3XVU69o0C9EmcVEtcSY/h8AAP//tl5GhAAAAAZJREFUAwBL8dkdfY2/OgAAAABJRU5ErkJggg=="

export const Art = Asset.bundle("coral", {
  course: Asset.json("data:application/json," + encodeURIComponent(track), Course, {
    sha256: "2547936b595c2d174174e2930d33eefebaf2a13aa48b196448824dca6115b9fd"
  }),
  car: Asset.texture(car)
})

export const manifest = Manifest.version("1", Art)

/** Space or a tap sends the car back to the start line. */
export const Pad = Input.actions("Sprint", {
  Restart: Input.button()
})
export const PadKeys = Input.bind(Pad, { Restart: [Input.key("Space"), Input.pointerDown()] })

export class Sprint extends Node.Service<Sprint>()("Sprint", {
  props: Schema.Struct({ course: Course }),
  make: Effect.fnUntraced(function*({ course }) {
    const x = yield* Node.state(course.start)
    yield* Node.connect(Input.pressed(Pad.Restart), () => x.set(course.start))
    yield* Node.process(x.update(at => Math.min(course.finish, at + course.speed)))
    return { course, x: x.get }
  })
}) {}
export const SprintGame = Node.simulation(Sprint, { input: [Pad], players: 1 })

/** The match of one sprint, on a course the garage has in hand. */
export interface OnCourse { readonly course: typeof Course.Type }

/** The page before there is a course, and `Run` once it is loaded: a node with the match and the picture of it. */
export const garageOf = <Self, Offered, Shape extends Offered, R>(Run: Node.Class<Self, Offered, OnCourse, R, string, Shape>) =>
  class Garage extends Node.Service<Garage>()("Garage", {
    make: Effect.fnUntraced(function*() {
      const failure = yield* Node.state<string | null>(null)
      const runs = yield* Node.group("Runs", Run)
      // Loading waits outside the tick. A load that fails becomes something the view can show instead.
      yield* Node.fork(Asset.acquire(Art.course).pipe(
        Effect.flatMap(course => runs.spawn({ course })),
        Effect.catch(error => failure.set(error.stage))
      ))
      return { failure: failure.get, ready: Effect.map(runs.all, ({ length }) => length > 0) }
    })
  }) {}
