/** The call sites of DESIGN.md on the real kit. `node usage.ts` runs them, after `pnpm run build:core`. */
import assert from "node:assert/strict"
import { Effect, Random } from "effect"
import { Node, Node2D } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { Scalar, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import * as Noise from "./Noise.ts"

// The camera shake of the guide, with noise in place of `sin` and `cos`. The place is the tick, so the size is in ticks.
class Rover extends Node.Service<Rover>()("Rover", {
  make: Effect.gen(function*() {
    yield* Node2D.place(Vec2.zero)
    return { crashed: yield* Node.signal() }
  })
}) {}
const wobble: Noise.Pattern = { size: 3 }
export class ShakyView extends Node.Service<ShakyView>()("ShakyView", {
  make: Effect.fn(function*(rover: Node.Observed<typeof Rover>) {
    const trauma = yield* Node.state(0), zoom = 1.5
    yield* Node.process(Effect.flatMap(Node.delta, dt => trauma.update(n => Math.max(0, n - 2 * dt))))
    yield* Draw2D.Camera.add("Camera", {
      zoom,
      offset: Effect.map(Effect.all([trauma.get, Node.tick]), ([n, tick]) => {
        const far = 18 * n ** 2 / zoom
        return Vec2.make(far * Noise.simplex(1, wobble, tick), far * Noise.simplex(2, wobble, tick))
      })
    })
    yield* Node.connect(rover.crashed, () => trauma.update(n => Math.min(1, n + 0.5)))
  })
}) {}

// A hilltop about every 200 m with detail down to 12 m, from 0 to 40 m high.
const hills: Noise.Pattern = { size: 200, octaves: 5 }
export const height = (seed: number, x: number, z: number) => 20 + 20 * Noise.simplex(seed, hills, x, z)

// Two maps of one world. Each has a seed of its own.
const land: Noise.Pattern = { size: 2000, octaves: 4 }, rain: Noise.Pattern = { size: 1200, octaves: 2 }
export function biome(seed: number, x: number, z: number) {
  const high = Noise.simplex(seed, land, x, z), wet = Noise.simplex(seed + 1, rain, x, z)
  return high < -0.2 ? "sea" : high > 0.6 ? "rock" : wet > 0.1 ? "forest" : wet > -0.4 ? "meadow" : "desert"
}

// Caves that are wider than they are high: `y` counts twice.
const caves: Noise.Pattern = { size: 24, octaves: 2 }
export const solid = (seed: number, x: number, y: number, z: number) => Noise.simplex(seed, caves, x, 2 * y, z) < 0.4

// The ground of a game from the side, in whole tiles.
const dunes: Noise.Pattern = { size: 30, octaves: 3 }
export const ground = (seed: number, column: number) => Math.round(12 + 6 * Noise.value(seed, dunes, column))

// A flag. The time is the last coordinate, and 1.5 units go by in a second.
const cloth: Noise.Pattern = { size: 2 }
export const flag = (x: number, y: number, seconds: number) => 0.3 * x * Noise.simplex(5, cloth, x - 3 * seconds, y, 1.5 * seconds)

// A world draws its seed once. The state holds the seed, and the ground is a function of it.
class Planet extends Node.Service<Planet>()("Planet", {
  make: Effect.gen(function*() {
    const seed = yield* Node.state(yield* Random.nextInt), at = yield* Node.state(0), up = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const x = yield* at.get
      yield* at.set(x + 8 * (yield* Node.delta))
      yield* up.set(Scalar.damp(yield* up.get, height(yield* seed.get, x, 0), 0.1, yield* Node.delta))
    }))
    return { seed: seed.get, up: up.get, renew: seed.update(seed => seed + 1) }
  })
}) {}
Effect.runSync(Effect.gen(function*() {
  const game = Node.simulation(Planet), one = yield* Story.simulate(game, { seed: 7 }), other = yield* Story.simulate(game, { seed: 8 })
  const see = (story: typeof one) => story.read(planet => Effect.all([planet.seed, planet.up]))
  one.tick(120)
  assert.notDeepEqual(see(one), see(other))
  const saved = one.checkpoint()
  other.restore(saved)
  one.tick(600)
  other.tick(600)
  assert.deepEqual(see(one), see(other))
  assert.equal(one.checkpoint(), other.checkpoint())
  console.log("The node in the checkpoint, [seed, at, up]:", JSON.stringify(JSON.parse(saved).tree.root.cells))
}).pipe(Effect.scoped))
const columns = Array.from({ length: 48 }, (_, i) => i)
console.log("Ground of a side-scroller:", columns.map(x => ground(7, x)).join(" "))
for (let z = 0; z < 6; z++) console.log(columns.map(x => biome(7, x * 90, z * 180)[0]).join(""), "  ", columns.map(x => solid(7, x, z * 2, 0) ? "#" : " ").join(""))

/** What must not compile. */
export const refused = (y: number | undefined) => {
  // @ts-expect-error a noise without a size has no scale
  Noise.simplex(1, { octaves: 5 }, 0)
  // @ts-expect-error the seed is missing
  Noise.simplex(hills, 0, 0)
  // @ts-expect-error the pattern is missing, so a coordinate cannot slip into the seed
  Noise.simplex(1, 0, 0)
  // @ts-expect-error a noise is asked at a place
  Noise.simplex(1, hills)
  // @ts-expect-error a coordinate that may be missing
  Noise.simplex(1, hills, 0, y)
}
