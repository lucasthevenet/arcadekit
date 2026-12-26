import { Three } from "@arcadekit/three"
import { Node } from "arcadekit"
import { Particles } from "arcadekit/particles"
import { Effect } from "effect"
import * as T from "three"
import { halfWidth } from "../race/course.ts"
import type { Flight } from "../race/craft.ts"
import { boostSpeed, cruiseSpeed, impactTicks } from "../race/pilot.ts"
import { Art } from "./art.ts"

// Pre-sample a short impact burst. Indexing by the simulation's remaining
// hit time keeps the sparks in sync through skipped frames, pause and restart.
function burst() {
  const emitter = Particles.make({
    capacity: 48,
    seed: 7,
    lifetime: [8, impactTicks],
    speed: [0.055, 0.4],
    direction: 0.55,
    spread: 1.9,
    gravity: { x: 0, y: -0.022 },
    size: [0.065, 0.005]
  })
  const row: Particles.Quad = { x: 0, y: 0, width: 0, height: 0, rotation: 0, alpha: 0, tint: 0 }
  emitter.burst({ x: 0, y: 0 }, 48)
  return Array.from({ length: impactTicks }, (_, age) => {
    const transforms = Array.from({ length: emitter.count }, (_, i) => {
      emitter.write(row, i)
      return new T.Matrix4()
        .makeRotationX(-row.rotation * 0.3)
        .scale(new T.Vector3(row.width, row.height, row.width * 13))
        .setPosition(row.x, Math.abs(row.y), age * (0.11 + (0.21 * (i % 7)) / 7))
    })
    emitter.step()
    return transforms
  })
}

const glow = (color: number, opacity: number) => ({
  geometry: new T.BoxGeometry(),
  material: new T.MeshBasicMaterial({
    color,
    opacity,
    blending: T.AdditiveBlending,
    transparent: true,
    depthWrite: false
  })
})
export const sparks = () => ({ ...glow(0xffb23c, 1), ages: burst() })
export const air = () => ({
  ...glow(0x57cfff, 0.32),
  streaks: Array.from({ length: 60 }, (_, i) => ({
    x: Math.sin(i * 42.2) * 10,
    y: Math.cos(i * 42.2) * 6 + 4,
    offset: (i * 103) % 61
  }))
})

// How far a craft is from its cruise to its boost speed.
export const surge = (speed: number) => Math.max(0, (speed - cruiseSpeed) / (boostSpeed - cruiseSpeed))

interface Props {
  readonly flight: Effect.Effect<Flight, never, Node.Current>
}

// Fly off the rail that the pilot has hit, whichever side that is on.
export class Sparks extends Node.Service<Sparks>()("Sparks", {
  make: Effect.fnUntraced(function* ({ flight }: Props) {
    const { geometry, material, ages } = (yield* Art).sparks
    yield* Three.paint(h =>
      Effect.map(flight, ({ hit, x }) => {
        const age = ages[impactTicks - hit]
        const side = Math.sign(x)
        return age
          ? h.instances("sparks", geometry, material, age.length, (matrix, i) => matrix.copy(age[i]!), {
              position: [side * (halfWidth - 0.25) - x, 0.6, 0],
              scale: [-side, 1, 1]
            })
          : null
      })
    )
  })
}) {}

// Streaks past the pilot while the craft is faster than it cruises.
export class Air extends Node.Service<Air>()("Air", {
  make: Effect.fnUntraced(function* ({ flight }: Props) {
    const { geometry, material, streaks } = (yield* Art).air
    yield* Three.paint(h =>
      Effect.map(flight, ({ distance, speed }) => {
        const boost = surge(speed)
        return boost > 0.1
          ? h.instances("air", geometry, material, streaks.length, (matrix, i) => {
              const { x, y, offset } = streaks[i]!
              matrix.makeScale(0.023, 0.023, boost * 6).setPosition(x, y, ((offset + distance) % 61) - 54)
            })
          : null
      })
    )
  })
}) {}
