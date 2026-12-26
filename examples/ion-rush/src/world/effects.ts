import { Three } from "@arcadekit/three"
import { Node } from "arcadekit"
import { Particles } from "arcadekit/particles"
import { Effect } from "effect"
import * as T from "three"
import { halfWidth } from "../race/course.ts"
import { impactTicks } from "../race/contacts.ts"
import { type Flight, Race } from "../race/craft.ts"
import { boostSpeed, cruiseSpeed } from "../race/pilot.ts"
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

// A glancing collision sprays hot fragments in both directions. Wind carries
// them aft (+Z) as they fall. Orient each streak along its current velocity.
function contactBurst() {
  const axis = new T.Vector3(0, 0, 1)
  return Array.from({ length: impactTicks }, (_, age) => {
    const t = age + 1
    const fade = 1 - age / impactTicks
    return Array.from({ length: 22 }, (_, i) => {
      const angle = i * Math.PI * (3 - Math.sqrt(5))
      const speed = 0.075 + 0.11 * Math.sin(i * 4.6) ** 2
      const vx = speed * Math.cos(angle)
      const vy = speed * Math.sin(angle) + 0.09
      const vz = 0.08 + (i % 7) * 0.024
      const position = new T.Vector3(vx * t, vy * t - 0.005 * t * t, vz * t)
      const direction = new T.Vector3(vx, vy - 0.01 * t, vz)
      const width = 0.046 * fade
      const scale = new T.Vector3(width, width, 1.8 * direction.length() * fade)
      return new T.Matrix4().compose(
        position,
        new T.Quaternion().setFromUnitVectors(axis, direction.normalize()),
        scale
      )
    })
  })
}

const glow = (color: T.ColorRepresentation, opacity: number) => ({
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
export const fragments = () => ({ ...glow(new T.Color(3.6, 1.45, 0.21), 1), ages: contactBurst() })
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
  readonly flight: Node.Reading<Flight>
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

// Only the first craft of a pair draws the burst. The parent follows the
// banked road, so a positive distance along the course is local negative Z.
export class Fragments extends Node.Service<Fragments>()("Fragments", {
  make: Effect.fnUntraced(function* ({
    slot,
    height
  }: {
    readonly slot: number
    readonly height: Node.Reading<number>
  }) {
    const { geometry, material, ages } = (yield* Art).fragments
    const race = yield* Race
    yield* Three.paint(h =>
      Effect.flatMap(race.contacts, contacts => {
        if (!contacts.length) return Effect.succeed(null)
        const active = contacts.filter(hit => hit.a === slot && hit.ticks > 0)
        if (!active.length) return Effect.succeed(null)
        return Effect.map(height, y =>
          active.map(hit => {
            const age = ages[impactTicks - hit.ticks]!
            return h.instances(
              `contact-${hit.a}-${hit.b}`,
              geometry,
              material,
              age.length,
              (matrix, i) => matrix.copy(age[i]!),
              { position: [hit.offsetX, y + 0.08, -hit.offsetD], scale: 0.58 + 0.42 * hit.strength }
            )
          })
        )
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
