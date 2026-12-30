/** How far `slide` takes a character that presses on the floor, as gravity makes it do on every tick. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

interface Block { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly d?: number }
interface Walk {
  readonly blocks: readonly Block[]
  /** Metres per second, and the way seen from above, which is 0 along x. */
  readonly speed: number
  readonly way?: number
  readonly shape?: "capsule" | "box"
  readonly snap?: number
  readonly step?: { readonly height: number; readonly width: number }
}
const whole: readonly Block[] = [{ x: 0, y: -0.5, w: 60, h: 1 }]
const tiles: readonly Block[] = Array.from({ length: 41 }, (_, i) => ({ x: i - 20, y: -0.5, w: 1, h: 1 }))

class Slab extends Node.Service<Slab>()("Slab", {
  make: ({ x, y, w, h, d = 24 }: Block) => Effect.as(Body3D.make(Body.fixed({ shape: Shape.box(w, h, d) }), { x, y, z: 0 }), {})
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ speed, way = 0, shape = "capsule", step, snap }: Walk) {
    const body = yield* Body3D.make(Body.kinematic({
      shape: shape === "box" ? Shape.box(0.6, 1.4, 0.6) : Shape.capsule(0.8, 0.3)
    }), { x: 0, y: 0.72, z: 0 })
    const rise = yield* Node.state(0), slow = yield* Node.state(0), x = speed * Scalar.cos(way), z = speed * Scalar.sin(way)
    yield* Node.process(Effect.gen(function*() {
      const { velocity } = yield* body.slide({ x, y: (yield* rise.get) - 20 * (yield* Node.delta), z }, { ...(step && { step }), ...(snap && { snap }) })
      yield* rise.set(velocity.y)
      if (velocity.x * x + velocity.z * z < speed * speed * 0.99) yield* slow.update(n => n + 1)
    }))
    return Effect.all({ at: body.pose.get, slow: slow.get })
  })
}) {}
class Yard extends Node.Service<Yard>()("Yard", {
  make: Effect.fnUntraced(function*(walk: Walk) {
    for (const [i, block] of walk.blocks.entries()) yield* Slab.add(`Slab${i}`, block)
    return { walker: yield* Walker.add("Walker", walk) }
  })
}) {}

/** The part of its way that it went in space, and on how many ticks it was slower. */
const space = (walk: Walk, ticks: number) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Yard), { props: walk }), { speed, way = 0 } = walk
  story.tick(ticks)
  const { at: { x, z }, slow } = story.read(({ walker }) => walker)
  return { x, z, part: (x * Scalar.cos(way) + z * Scalar.sin(way)) / (speed * ticks / 60), slow }
}).pipe(Effect.scoped, Effect.provide(Jolt3D.layer)))

it("goes as far as it is told on a flat floor", async () => {
  let slowest = 1, late = 0
  for (const blocks of [whole, tiles]) for (const shape of ["capsule", "box"] as const) for (const speed of [0.5, 3]) for (const way of [0, 0.7, 2]) {
    const { part, slow } = await space({ blocks, shape, speed, way }, 180)
    slowest = Math.min(slowest, part)
    late += slow
  }
  expect(slowest).toBeGreaterThan(0.99)
  // Of 4,320 ticks.
  expect(late).toBeLessThan(5)
})

it("does not get into a large step that is too high to climb", async () => {
  // A cast has few digits left at a face of this size.
  const floor = { x: 0, y: -0.5, w: 80, h: 1, d: 80 }, step = { height: 0.3, width: 0.2 }
  for (const [h, d, speed, way] of [[0.33, 80, 2, 0.25], [0.34, 80, 4, 0.7], [0.33, 80, 2, 0.52], [0.33, 40, 2, 0.61]] as const) {
    const { x } = await space({ blocks: [floor, { x: 7, y: h / 2, w: 10, h, d }], step, snap: 0.1, speed, way }, 200)
    // The face is at 2, and the character is 0.3 wide on each side.
    expect(x, `${h} high, at ${speed} to ${way}`).toBeLessThan(1.7)
  }
})

it("goes on along a wall that it leans on, and keeps its gap", async () => {
  for (const shape of ["capsule", "box"] as const) for (const way of [0.7, 1.1]) {
    const { x, z } = await space({ blocks: [...whole, { x: 3, y: 2, w: 1, h: 6 }], shape, speed: 3, way }, 180)
    // The face of the wall is at 2.5, and the gap is 0.01.
    expect(x, `${shape} to ${way}`).toBeCloseTo(2.19, 2)
    // It loses what goes into the wall, and only that.
    expect(z / (9 * Scalar.sin(way)), `${shape} to ${way}`).toBeGreaterThan(0.97)
  }
})
