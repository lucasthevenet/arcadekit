import { Duration, Effect, Schema } from "effect"
import { Input, Node, Seat } from "arcadekit"
import { Viewport, Camera2D } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"

export const surface = Viewport.make(960, 480)
export const park = Bounds2.make(Vec2.zero, Vec2.make(1920, 960))
export const map = Camera2D.minimap(park, Viewport.make(220, 110, 370, 350))
export const colors = ["#ff6443", "#60cbff"] as const
/** Where every rover starts, and the camera each is followed with. */
export function setup(split: boolean, zoom: number) {
  return Viewport.split(surface, split ? 2 : 1, 1, 6).map((viewport, i) => {
    const at = Vec2.make(440 + 900 * i, 465)
    return { camera: Camera2D.make({ viewport, bounds: park, zoom, center: at }), at, goal: at, heading: 0, color: colors[i]! }
  })
}
export type Trail = ReturnType<typeof setup>[number]
export function travel(trail: Trail): Trail {
  const { goal } = trail, distance = Vec2.distance(trail.at, goal), moving = distance > 0
  const at = moving ? Vec2.lerp(trail.at, goal, Math.min(1, 7 / distance)) : trail.at
  return {
    ...trail, at, heading: moving ? Vec2.angle(Vec2.subtract(goal, trail.at)) : trail.heading,
    camera: Camera2D.follow(trail.camera, at, { deadZone: Vec2.make(48, 48), response: .14 })
  }
}

/** Tap a trail to drive there, or the map to send the selected rover farther away. */
export const Pad = Input.actions("Trails", {
  Tap: Input.button([Input.click({ surface: true })]),
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Split: Input.button(),
  Shake: Input.button(),
  Zoom: Input.choice({ zoom: Schema.Finite })
})

const shaking = 30

/** One rover on its way, and the camera it is seen through. */
export class Rover extends Node.Service<Rover>()("Rover", {
  make: Effect.fnUntraced(function*({ start }: { readonly start: Trail }) {
    const trail = yield* Node.state(start)
    const rest = yield* Node.timer(Duration.seconds(shaking / 60))
    yield* Node.process(trail.update(travel))
    return {
      drive: (goal: Vec2.Vec2) => trail.update(now => ({ ...now, goal })),
      zoom: (zoom: number) => trail.update(now => ({ ...now, camera: Camera2D.make({ ...now.camera, zoom }) })),
      shake: rest.start(),
      /** The trail as it is drawn, with a camera that may be shaking. */
      shown: Effect.map(Effect.all([trail.get, rest.left]), ([now, left]): Trail => ({
        ...now, camera: Camera2D.shake(now.camera, { amplitude: 14, duration: shaking, elapsed: shaking - left * 60 })
      }))
    }
  })
}) {}

/** The page. Nothing here is simulated or saved, so its nodes may hold cameras. */
export class TwinTrails extends Node.Service<TwinTrails>()("TwinTrails", {
  make: Effect.fnUntraced(function*() {
    const zoom = yield* Node.state(1)
    const active = yield* Node.state(0)
    const rovers = yield* Node.group("Rovers", Rover)
    const open = Effect.fnUntraced(function*(split: boolean) {
      yield* rovers.free()
      for (const start of setup(split, yield* zoom.get)) yield* rovers.spawn({ start })
      yield* active.set(0)
    })
    yield* open(true)
    const selected = Effect.map(Effect.all([rovers.all, active.get]), ([all, at]) => all[at]!)

    yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fnUntraced(function*({ by }) {
      const { X, Y } = yield* Seat.of(by).read(Pad)
      const tapped = Vec2.make((X + 1) / 2 * surface.width, (Y + 1) / 2 * surface.height)
      if (Viewport.contains(map.viewport, tapped)) return yield* (yield* selected).drive(map.screenToWorld(tapped))
      for (const [index, rover] of (yield* rovers.all).entries()) {
        const { camera } = yield* rover.shown
        if (!Viewport.contains(camera.viewport, tapped)) continue
        yield* active.set(index)
        return yield* rover.drive(camera.screenToWorld(tapped))
      }
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Split), Effect.fnUntraced(function*() {
      yield* open((yield* rovers.all).length === 1)
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Shake), Effect.fnUntraced(function*() {
      yield* (yield* selected).shake
    }))
    yield* Node.connect(Seat.anyone.pressed(Pad.Zoom), Effect.fnUntraced(function*({ data }) {
      yield* zoom.set(data.zoom)
      for (const rover of yield* rovers.all) yield* rover.zoom(data.zoom)
    }))
    return {
      zoom: zoom.get, active: active.get,
      trails: Effect.flatMap(rovers.all, Effect.forEach(rover => rover.shown))
    }
  })
}) {}
