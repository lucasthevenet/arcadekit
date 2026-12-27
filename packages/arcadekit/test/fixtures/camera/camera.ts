import { Effect } from "effect"
import { Input, Node, Node2D } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"

export const size = [960, 480] as const
export const park = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
export const colors = ["#ff6443", "#60cbff"] as const
/** The parts of the picture, for one rover and for two of them side by side. */
export const parts = {
  whole: [{ x: 0, y: 0, width: 960, height: 480 }],
  halves: [{ x: 0, y: 0, width: 477, height: 480 }, { x: 483, y: 0, width: 477, height: 480 }],
  map: { x: 370, y: 350, width: 220, height: 110 }
}

/** Tap a trail to drive there, or the map to send the selected rover farther away. */
export const Pad = Input.actions("Trails", { Tap: Input.button(), Split: Input.button(), Shake: Input.button() })
export const PadKeys = Input.bind(Pad, { Tap: [Input.pointerDown()], Split: [], Shake: [] })

/** One rover on its way. */
export class Rover extends Node.Service<Rover>()("Rover", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: Vec2.Vec2 }) {
    const at = yield* Node.state(start), goal = yield* Node.state(start), heading = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const from = yield* at.get, to = yield* goal.get, distance = Vec2.distance(from, to)
      if (distance === 0) return
      yield* at.set(Vec2.lerp(from, to, Math.min(1, 7 / distance)))
      yield* heading.set(Vec2.angle(Vec2.subtract(to, from)))
    }))
    return { at: at.get, goal: goal.get, heading: heading.get, drive: goal.set, shown: Node.between(at.get, Vec2.lerp) }
  })
}) {}

/** Looks at a rover, and never past the edge of the park. */
export class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*({ rover, zoom }: { readonly rover: typeof Rover.Service; readonly zoom: Node.Reading<number> }) {
    yield* Node2D.bind(rover.shown)
    return yield* Draw2D.Camera.add("Camera", { zoom, limits: park, smoothing: "110 millis", drag: 0.1 })
  })
}) {}
