/** How far `slide` takes a character that presses on the floor, as gravity makes it do on every tick. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Node } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { type EngineLayer, engines } from "./engines.ts"

interface Block { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly angle?: number }
interface Walk {
  readonly blocks: readonly Block[]
  /** Metres per second. */
  readonly speed: number
  readonly shape?: "capsule" | "box"
  readonly slide?: boolean
  readonly step?: { readonly height: number; readonly width: number }
  /** Where it starts. A little above the floor without it. */
  readonly y?: number
}
const whole: readonly Block[] = [{ x: 0, y: -0.5, w: 60, h: 1 }]
const tiles: readonly Block[] = Array.from({ length: 41 }, (_, i) => ({ x: i - 20, y: -0.5, w: 1, h: 1 }))

class Slab extends Node.Service<Slab>()("Slab", {
  make: ({ x, y, w, h, angle = 0 }: Block) => Effect.as(Body2D.make(Body.fixed({ shape: Shape.box(w, h) }), { x, y, angle }), {})
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ speed, shape = "capsule", slide = true, step, y = 0.72 }: Walk) {
    const body = yield* Body2D.make(Body.kinematic({ shape: shape === "box" ? Shape.box(0.6, 1.4) : Shape.capsule(0.8, 0.3) }), { x: 0, y })
    const rise = yield* Node.state(0), slow = yield* Node.state(0), walls = yield* Node.state(0), floors = yield* Node.state(0), stands = yield* Node.state(false)
    yield* Node.process(Effect.gen(function*() {
      const { velocity, grounded, collisions } = yield* body.slide({ x: speed, y: (yield* rise.get) - 20 * (yield* Node.delta) }, { slide, ...(step && { step }) })
      yield* rise.set(velocity.y)
      yield* stands.set(grounded)
      if (Math.abs(velocity.x) < Math.abs(speed) * 0.99) yield* slow.update(n => n + 1)
      if (collisions.some(({ normal }) => normal.y < 0.7)) yield* walls.update(n => n + 1)
      if (collisions.some(({ normal }) => normal.y > 0.99)) yield* floors.update(n => n + 1)
    }))
    return Effect.all({ at: body.pose.get, slow: slow.get, walls: walls.get, floors: floors.get, stands: stands.get })
  })
}) {}
class Plane extends Node.Service<Plane>()("Plane", {
  make: Effect.fnUntraced(function*(walk: Walk) {
    for (const [i, block] of walk.blocks.entries()) yield* Slab.add(`Slab${i}`, block)
    return { walker: yield* Walker.add("Walker", walk) }
  })
}) {}
/** Where it is, and what it met, after so many ticks in the plane. */
const plane = (layer: EngineLayer, walk: Walk, ticks: number) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Plane), { props: walk })
  story.tick(ticks)
  return story.read(({ walker }) => walker)
}).pipe(Effect.scoped, Effect.provide(layer)))
describe("a character that presses on a flat floor", () => {
  it.each(engines)("goes as far as it is told in the plane, and meets no wall, on $name", async ({ layer }) => {
    for (const blocks of [whole, tiles]) for (const shape of ["capsule", "box"] as const) for (const speed of [0.5, 3, -3, 6]) {
      const ticks = 180, { at, slow, walls, floors, stands } = await plane(layer, { blocks, shape, speed }, ticks), told = `${shape} at ${speed} on ${blocks.length}`
      expect(Math.abs(at.x / (speed * ticks / 60) - 1), told).toBeLessThan(0.01)
      expect({ slow, walls, stands }, told).toEqual({ slow: 0, walls: 0, stands: true })
      expect(floors, told).toBeGreaterThan(ticks / 4)
      expect(at.y, told).toBeCloseTo(0.71, 1)
    }
  })

})

it.each(engines)("a wall still stops it, and is named, on $name", async ({ layer }) => {
  const { at, walls } = await plane(layer, { blocks: [...whole, { x: 3, y: 2, w: 1, h: 6 }], speed: 3 }, 180)
  // The face of the wall is at 2.5.
  expect(at.x).toBeCloseTo(2.19, 2)
  expect(walls).toBeGreaterThan(120)
})

it.each(engines)("climbs a step that it stands at, and not one that is too high, on $name", async ({ layer }) => {
  const climb = (h: number, shape: "capsule" | "box") => plane(layer, { blocks: [...whole, { x: 8, y: h / 2, w: 10, h }], speed: 3, shape, step: { height: 0.25, width: 0.15 } }, 120)
  for (const shape of ["capsule", "box"] as const) {
    expect((await climb(0.2, shape)).at.x, shape).toBeGreaterThan(5.7)
    expect((await climb(0.3, shape)).at.x, shape).toBeLessThan(3)
  }
})

it.each(engines)("keeps its speed when it lands, on $name", async ({ layer }) => {
  for (let i = 0; i < 40; i++) {
    const { slow } = await plane(layer, { blocks: whole, speed: 3, y: 1 + i / 97 }, 60)
    expect(slow, `from ${1 + i / 97}`).toBe(0)
  }
})

it.each(engines)("does not help it up a slope, or hold it on one that is too steep, on $name", async ({ layer }) => {
  const slope = (degrees: number) => ({ x: 0, y: -0.5 / Scalar.cos(Scalar.radians(degrees)), w: 60, h: 1, angle: Scalar.radians(degrees) })
  // Uphill it presses against the slope, which costs it some of its way, as it always did.
  expect((await plane(layer, { blocks: [slope(15)], speed: 3 }, 180)).at.x).toBeCloseTo(8.73, 1)
  expect((await plane(layer, { blocks: [slope(55)], speed: 3 }, 180)).at.x).toBeLessThan(0.3)
  expect((await plane(layer, { blocks: [slope(55)], speed: 0 }, 180)).at.x).toBeLessThan(-1)
})

it.each(engines)("stops at what it meets first when it may not slide, on $name", async ({ layer }) => {
  expect((await plane(layer, { blocks: whole, speed: 3, slide: false }, 60)).at.x).toBeLessThan(1)
})
