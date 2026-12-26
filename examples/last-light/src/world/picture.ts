import { Gpu } from "@arcadekit/gpu"
import { Node, Node3D } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Effect } from "effect"
import type { Engine, Frame } from "./engine.ts"
import { world } from "./given.ts"
import type { Vec } from "./mesh.ts"
import { align } from "./rider/turn.ts"
import type { SceneState } from "./scene.ts"
import type { Stage } from "./world.ts"

/** Both passes look through the same lens, including its roll in a bend. */
class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.fnUntraced(function* (frame: Node.Reading<Frame>) {
    yield* Node3D.bind(Effect.map(frame, ({ lens: { eye, right, up } }) => ({
      ...Vec3.fromTuple(eye),
      rotation: Quat.make(...align([1, 0, 0], [0, 1, 0], right, up))
    })))
    const projection = Effect.map(frame, ({ lens }) => ({
      kind: "perspective" as const, fov: 2 * Math.atan(lens.spread[1])
    }))
    const lens = { near: 0.1, far: 30000, projection }
    yield* Gpu.look(world.camera, lens)
    yield* Gpu.look(world.clear, lens)
  })
}) {}

interface Shadow {
  readonly eye: Gpu.Eye
  readonly sun: Vec
  readonly reach: number
  readonly around: Node.Reading<Vec>
}

class Sun extends Node.Service<Sun>()("Sun", {
  make: Effect.fnUntraced(function* ({ eye, sun, reach, around }: Shadow) {
    yield* Node3D.bind(Effect.map(around, Vec3.fromTuple))
    yield* Gpu.look(eye, { sun, reach })
  })
}) {}

class Sea extends Node.Service<Sea>()("Sea", {
  make: Effect.fnUntraced(function* (center: Node.Reading<Vec>) {
    yield* Node3D.bind(Effect.map(center, Vec3.fromTuple))
    yield* Gpu.row(world.sea, {})
  })
}) {}

const eyes = Effect.fnUntraced(function* ({ course, bounds, water }: Engine, frame: Node.Reading<Frame>) {
  const { road, evening: { sun } } = course
  // Move the maps ahead in steps, so the shadows of stationary things can be reused.
  const ahead = (metres: number, up: number, step: number) => Effect.map(frame, ({ state }): Vec => {
    const p = road.at(state.player.s + metres)
    const snap = (n: number) => Math.round(n / step) * step
    return [snap(p.x), snap(p.y + up), snap(p.z)]
  })
  yield* Chase.add("Chase", frame)
  yield* Sun.add("Body", { eye: world.body, sun, reach: 3, around: Effect.map(frame, f => f.center) })
  yield* Sun.add("Near", { eye: world.near, sun, reach: 22, around: ahead(9, 2, 2) })
  yield* Sun.add("Wide", { eye: world.wide, sun, reach: 85, around: ahead(52, 8, 8) })
  yield* Sun.add("Course", { eye: world.still, sun, reach: bounds.reach, around: Effect.succeed(bounds.around) })
  if (water) yield* Sea.add("Sea", Effect.map(frame, f => water(f.lens.eye)))
})

/** The course owns the GPU buffers across rides. The bench supplies its own clock to draw a precise moment. */
export const show = Effect.fnUntraced(function* (
  { engine, loaded }: Stage, scene: Node.Reading<SceneState>, time = () => performance.now() / 1000
) {
  // Sample the full interval. After a long stall the cloth and camera need a cut, even when the host caps its delta.
  let seconds = time()
  let current: { readonly screen: Browser.Screen; readonly frame: Frame } | undefined
  yield* Node.frame(() => Effect.sync(() => {
    seconds = time()
    current = undefined
  }))
  // The surface supplies one screen to all bindings in a draw. A paused inspector can paint again without a frame
  // callback. Read the size and interpolate here, so every binding sees the same step, whichever asks first.
  const frame = Effect.gen(function* () {
    const screen = yield* Browser.screen
    if (current?.screen === screen) return current.frame
    const [width, height] = screen.size
    const state = yield* scene
    current = { screen, frame: engine.step({ state, time: seconds, aspect: width && height ? width / height : 1 }) }
    return current.frame
  })
  const read = <K extends keyof Frame["data"]>(key: K) => Effect.map(frame, f => f.data[key])
  yield* Gpu.show(loaded, {
    ...engine.fixed,
    camera: Gpu.fromNodes, clear: Gpu.fromNodes,
    body: Gpu.fromNodes, near: Gpu.fromNodes, wide: Gpu.fromNodes, still: Gpu.fromNodes,
    riders: Gpu.fromNodes, cars: Gpu.fromNodes, glass: Gpu.fromNodes, lamps: Gpu.fromNodes, sea: Gpu.fromNodes,
    frame: read("frame"), traffic: read("traffic"), bars: read("bars"), lain: read("lain"),
    bones: read("bones"), poses: read("poses"), bodies: read("bodies"),
    plain: read("plain"), leaves: read("leaves"), trunks: read("trunks"), greens: read("greens"), strewn: read("strewn"),
    loose: read("loose"), puffs: read("puffs"), grit: read("grit"), marks: read("marks"), motes: read("motes")
  })
  yield* eyes(engine, frame)
  return frame
})
