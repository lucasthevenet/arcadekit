import { Draw3D } from "@arcadekit/three"
import { Node, Node3D } from "arcadekit"
import { Effect } from "effect"
import * as T from "three"
import { length } from "../race/course.ts"
import { type Craft, Race } from "../race/craft.ts"
import { cruiseSpeed } from "../race/boost.ts"
import type { Rival } from "../race/rival.ts"
import { Art } from "./art.ts"
import { Air, Fragments, Sparks } from "./effects.ts"
import { paradeRival } from "./parade.ts"
import { pose } from "./track.ts"

// Interpolate track coordinates before projecting the craft onto a banked turn.
export function glide<C extends Craft>(from: C, to: C, t: number): C {
  const mix = (a: number, b: number) => a + t * (b - a)
  return {
    ...to,
    distance: mix(from.distance, to.distance),
    x: mix(from.x, to.x),
    speed: mix(from.speed, to.speed)
  }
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
    const seconds = Effect.map(Node.between(race.clock), ticks => ticks / 60)
    const hover = Effect.map(seconds, time => {
      const wave = Math.sin(time * 5 + slot)
      return { height: 1.06 + 0.08 * wave, pitch: 0.018 * wave }
    })

    yield* Node3D.bind(
      Effect.zipWith(hover, lean, ({ height, pitch }, lean) => ({
        x: 0,
        y: height,
        z: 0,
        rotation: new T.Quaternion().setFromEuler(new T.Euler(pitch, -lean * 0.18, -lean * 0.38))
      }))
    )
    yield* Draw3D.Mesh.add("Hull", hull)
    yield* Draw3D.Mesh.add("Lights", lights)
    yield* Draw3D.Mesh.add("Plumes", {
      ...plumes,
      position: [0, -0.123, 2.517],
      scale: Effect.zipWith(seconds, craft, (time, { speed }) => {
        const flare = 1 + 0.04 * Math.sin(time * 64) + 0.06 * Math.sin(time * 39)
        return [1, flare, (0.66 + (speed / cruiseSpeed) ** 2 * 2.42) * flare] as const
      })
    })
    return { height: Effect.map(hover, pose => pose.height) }
  })
}) {}

// Ground light and fragments follow the road's bank, independently of
// the ship's lean. The fragment source follows the hovering hull.
const addCraft = Effect.fn(function* (props: Flying) {
  yield* Draw3D.Mesh.add("Shadow", { ...(yield* Art).shadow, position: [0, 0.1, 0] })
  const { height } = yield* Ship.add("Ship", props)
  yield* Fragments.add("Fragments", { slot: props.slot, height })
})

export class PilotView extends Node.Service<PilotView>()("PilotView", {
  make: Effect.gen(function* () {
    const race = yield* Race
    const flight = Node.between(race.pilot, glide)
    const lean = Node.between(Effect.map(race.pilot, now => now.lean))

    yield* Node3D.bind(Effect.map(flight, ({ distance, x }) => pose(distance, x)))
    yield* Sparks.add("Sparks", { flight })
    yield* Air.add("Air", { flight })
    yield* addCraft({ slot: 0, craft: flight, lean })
  })
}) {}

export class RivalView extends Node.Service<RivalView>()("RivalView", {
  make: Effect.fn(function* (rival: Node.Observed<typeof Rival>) {
    const race = yield* Race
    const pilot = Node.between(race.pilot, glide)
    const craft = Effect.zipWith(Node.between(rival.craft, glide), pilot, (ship, pilot) =>
      pilot.finished ? paradeRival(ship, pilot) : ship
    )

    // One that is behind the next bends is lost in the haze, and has no place.
    yield* Node3D.bind(
      Effect.zipWith(craft, pilot, ({ distance, x }, pilot) => {
        const ahead = (((distance - pilot.distance) % length) + length) % length
        // Leave the hero and the sweeping camera a clear foreground.
        if (pilot.finished && Math.min(ahead, length - ahead) < 12) return undefined
        return ahead > 440 && ahead < length - 8 ? undefined : pose(distance, x)
      })
    )
    yield* addCraft({ slot: rival.slot + 1, craft, lean: Effect.succeed(0) })
  })
}) {}
