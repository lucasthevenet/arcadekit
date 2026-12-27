import { Draw3D } from "@arcadekit/three"
import { Node, Node3D } from "arcadekit"
import { Effect } from "effect"
import * as T from "three"
import { length } from "../race/course.ts"
import { type Craft, Race } from "../race/craft.ts"
import { cruiseSpeed, type Pilot } from "../race/pilot.ts"
import type { Rival } from "../race/rival.ts"
import { Art } from "./art.ts"
import { Air, Sparks } from "./effects.ts"
import { Engine } from "../game/sounds.ts"
import { Audio3D } from "../../audio.ts"
import { pose } from "./track.ts"

// Between two ticks a craft moves on along the track, and not straight ahead.
export function glide<C extends Craft>(from: C, to: C, t: number): C {
  const mix = (a: number, b: number) => a + t * (b - a)
  return { ...to, distance: mix(from.distance, to.distance), x: mix(from.x, to.x), speed: mix(from.speed, to.speed) }
}

interface Flying {
  readonly slot: number
  readonly craft: Node.Reading<Craft>
  readonly lean: Node.Reading<number>
}

// Hovers over the node that adds it, and leans into a bend.
class Ship extends Node.Service<Ship>()("Ship", {
  make: Effect.fn(function* ({ slot, craft, lean }: Flying) {
    const { hull, lights, plumes } = (yield* Art).ships[slot]!
    const race = yield* Race
    const seconds = Effect.map(race.clock, ticks => ticks / 60)

    yield* Node3D.bind(
      Effect.zipWith(seconds, lean, (time, lean) => ({
        x: 0,
        y: 1.06 + 0.08 * Math.sin(time * 5 + slot),
        z: 0,
        rotation: new T.Quaternion().setFromEuler(
          new T.Euler(0.018 * Math.sin(time * 5 + slot), -lean * 0.18, -lean * 0.38)
        )
      }))
    )
    yield* Draw3D.Mesh.add("Hull", hull)
    yield* Draw3D.Mesh.add("Lights", lights)
    yield* Draw3D.Mesh.add("Plumes", {
      ...plumes,
      position: [0, -0.123, 2.68],
      scale: Effect.zipWith(seconds, craft, (time, { speed }) => {
        const flare = 1 + 0.04 * Math.sin(time * 64) + 0.06 * Math.sin(time * 39)
        return [1, flare, (0.19 + (speed / cruiseSpeed) ** 2 * 2.36) * flare] as const
      })
    })
  })
}) {}

export class PilotView extends Node.Service<PilotView>()("PilotView", {
  make: Effect.fn(function* (pilot: Node.Observed<typeof Pilot>) {
    const flight = Node.between(pilot.flight, glide)
    const lean = Node.between(Effect.map(pilot.flight, now => now.lean))

    yield* Node3D.bind(Effect.map(flight, ({ distance, x }) => pose(distance, x)))
    yield* Draw3D.Mesh.add("Shadow", { ...(yield* Art).shadow, position: [0, 0.1, 0] })
    yield* Sparks.add("Sparks", { flight })
    yield* Air.add("Air", { flight })
    yield* Ship.add("Ship", { slot: 0, craft: flight, lean })
    // Nothing announces the end of a flight to this node, so it looks on every tick.
    const engine = yield* Audio3D.add("Engine", Engine)
    yield* Node.process(
      Effect.flatMap(Node.confirmed(pilot.flight), now => (now?.finished ? engine.stop("turbine") : engine.play("turbine")))
    )
  })
}) {}

export class RivalView extends Node.Service<RivalView>()("RivalView", {
  make: Effect.fn(function* (rival: Node.Observed<typeof Rival>) {
    const race = yield* Race
    const craft = Node.between(rival.craft, glide)
    const pilot = Node.between(race.pilot, glide)

    // One that is behind the next bends is lost in the haze, and has no place.
    yield* Node3D.bind(
      Effect.zipWith(craft, pilot, ({ distance, x }, pilot) => {
        const ahead = (((distance - pilot.distance) % length) + length) % length
        return ahead > 440 && ahead < length - 8 ? undefined : pose(distance, x)
      })
    )
    yield* Draw3D.Mesh.add("Shadow", { ...(yield* Art).shadow, position: [0, 0.1, 0] })
    yield* Ship.add("Ship", { slot: rival.slot + 1, craft, lean: Effect.succeed(0) })
  })
}) {}
