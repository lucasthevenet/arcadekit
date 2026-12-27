import { Draw3D } from "@arcadekit/three"
import { Node, Node3D } from "arcadekit"
import { Effect } from "effect"
import { impactTicks } from "../race/contacts.ts"
import { length } from "../race/course.ts"
import { Race } from "../race/craft.ts"
import { Art } from "./art.ts"
import { paradeCamera, raceCamera } from "./camera.ts"
import { glide } from "./crafts.ts"
import { surge } from "./effects.ts"
import { Lens } from "./optics.ts"
import { frame } from "./track.ts"
import { tunnelLight } from "./tunnel.ts"

type View = ReturnType<typeof raceCamera>
interface Shot {
  readonly view: Node.Reading<View>
  readonly power: Node.Reading<number>
  readonly inside: Node.Reading<number>
}

class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fn(function* ({ view, power, inside }: Shot) {
    const lens = yield* Lens
    yield* Node3D.bind(Effect.map(view, ({ eye: { x, y, z }, rotation }) => ({ x, y, z, rotation })))
    return yield* Draw3D.Camera.add("Camera", {
      near: 0.45,
      far: 1900,
      fov: Effect.map(view, ({ fov }) => fov),
      panel: Effect.zipWith(power, inside, lens.expose)
    })
  })
}) {}

// Follow the pilot's interpolated track position. The sky follows the eye's
// position only, so looking into a bend leaves the sun on the horizon.
export class Chase extends Node.Service<Chase>()("Chase", {
  make: Effect.gen(function* () {
    const race = yield* Race
    const { sun, quality } = yield* Lens
    const { sky } = yield* Art
    const motion = typeof window === "undefined" ? undefined : window.matchMedia("(prefers-reduced-motion: reduce)")
    const flight = Node.between(race.pilot, glide)
    const lean = Node.between(Effect.map(race.pilot, now => now.lean))
    const clock = Node.between(race.clock)
    const power = Effect.map(flight, ({ speed }) => surge(speed))
    const lap = Effect.map(flight, ({ distance }) => distance % length)
    const inside = Effect.map(lap, tunnelLight)
    const view = Effect.gen(function* () {
      const { distance, x, speed, finished } = yield* flight
      const reducedMotion = motion?.matches ?? false
      if (finished) return paradeCamera(distance, x, window.innerWidth, window.innerHeight, reducedMotion)
      return raceCamera(frame(distance), {
        d: distance,
        x,
        speed,
        lean: yield* lean,
        time: (yield* clock) / 60,
        boost: surge(speed),
        narrow: window.innerWidth < window.innerHeight,
        reducedMotion
      })
    })

    const shadowSize = Effect.sync(() => (quality.resolution() < 0.7 ? 1024 : 2048))
    yield* Draw3D.DirectionalLight.add("Sun", {
      color: 0xffd09f,
      intensity: 4,
      castShadow: true,
      shadowBias: -0.00016,
      shadowSize,
      position: Effect.zipWith(flight, shadowSize, ({ distance }, size) => sun.follow(frame(distance), size))
    })
    yield* Draw3D.PointLight.add("Tunnel strips", {
      color: 0x41cfff,
      position: Effect.map(flight, ({ distance, x }) => {
        const f = frame(distance)
        return f
          .at(x - 2, 6)
          .addScaledVector(f.forward, 1.6)
          .toArray()
      }),
      intensity: Effect.zipWith(inside, lap, (weight, d) => weight * (124 + 20 * Math.cos((d * Math.PI) / 6)))
    })
    yield* Draw3D.Mesh.add("Sky", {
      geometry: sky.geometry,
      material: sky.material,
      position: Effect.map(view, ({ eye }) => eye.toArray())
    })
    const camera = yield* Eye.add("Eye", { view, power, inside })

    // A paused session holds the same impact for many page ticks. Trigger
    // only on the first one, taking the strongest impact in a pile-up.
    const lastImpact = yield* Node.state(-1)
    yield* Node.process(
      Effect.gen(function* () {
        const tick = yield* race.clock
        if (tick === (yield* lastImpact.get)) return
        const { hit, finished } = yield* race.pilot
        if (finished) return
        let strength = hit === impactTicks ? 1 : 0
        for (const contact of yield* race.contacts) {
          if (contact.a === 0 && contact.ticks === impactTicks) {
            strength = Math.max(strength, 0.55 * contact.strength)
          }
        }
        if (strength === 0) return
        yield* lastImpact.set(tick)
        if (!motion?.matches) yield* camera.shake({ amplitude: 12 * strength, duration: "400 millis" })
      })
    )
  })
}) {}
