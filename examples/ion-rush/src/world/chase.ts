import { Draw3D } from "@arcadekit/three"
import { Node, Node3D } from "arcadekit"
import { Effect } from "effect"
import * as T from "three"
import { Race } from "../race/craft.ts"
import { impactTicks } from "../race/pilot.ts"
import { Art } from "./art.ts"
import { glide } from "./crafts.ts"
import { surge } from "./effects.ts"
import { frame } from "./track.ts"

interface View {
  readonly eye: T.Vector3
  readonly rotation: T.Quaternion
  readonly fov: number
}

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function* ({ view }: { readonly view: Effect.Effect<View, never, Node.Current> }) {
    yield* Node3D.bind(Effect.map(view, ({ eye: { x, y, z }, rotation }) => ({ x, y, z, rotation })))
    yield* Draw3D.Camera.add("Camera", { far: 1750, fov: Effect.map(view, ({ fov }) => fov) })
  })
}) {}

// Follows the pilot and looks into the next bend. A hit on the rail shakes it.
export class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.fnUntraced(function* () {
    const race = yield* Race
    const view = Effect.zipWith(
      Node.between(race.pilot, glide),
      race.clock,
      ({ distance, x, speed, hit }, ticks): View => {
        const time = ticks / 60
        const shake = hit / impactTicks
        const f = frame(distance)
        const eye = f
          .at(0.84 * x + shake * 0.16 * Math.sin(time * 121), 4.55 + shake * 0.18 * Math.cos(time * 85))
          .addScaledVector(f.forward, -10.4)
        const target = frame(distance + 21).at(0.75 * x, 0.75)
        return {
          eye,
          rotation: new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(eye, target, f.up)),
          fov: 57 + speed * 0.045 + surge(speed) * 7 + (window.innerWidth < window.innerHeight ? 22 : 0)
        }
      }
    )
    // The sky goes along, so nobody ever gets nearer to it.
    yield* Draw3D.Mesh.add("Sky", {
      ...(yield* Art).sky,
      position: Effect.map(view, ({ eye }) => eye.toArray())
    })
    yield* Eye.add("Eye", { view })
  })
}) {}
