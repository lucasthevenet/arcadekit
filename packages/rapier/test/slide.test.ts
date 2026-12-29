/** How far `slide` takes a character that presses on the floor, as gravity makes it do on every tick. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Node } from "arcadekit"
import { Scalar } from "arcadekit/math"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

interface Block { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly d?: number; readonly angle?: number }
interface Walk {
  readonly blocks: readonly Block[]
  /** Metres per second, and the way seen from above, which is 0 along x. */
  readonly speed: number
  readonly way?: number
  readonly shape?: "capsule" | "box"
  readonly slide?: boolean
  readonly snap?: number
  readonly step?: { readonly height: number; readonly width: number }
  /** Where it starts. A little above the floor without it. */
  readonly y?: number
}
const whole: readonly Block[] = [{ x: 0, y: -0.5, w: 60, h: 1 }]
const tiles: readonly Block[] = Array.from({ length: 41 }, (_, i) => ({ x: i - 20, y: -0.5, w: 1, h: 1 }))

class Block2 extends Node.Service<Block2>()("Block2", {
  make: ({ x, y, w, h, angle = 0 }: Block) => Effect.as(Body2D.make(Body.fixed({ shape: Shape.box(w, h) }), { x, y, angle }), {})
}) {}
class Walker2 extends Node.Service<Walker2>()("Walker2", {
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
    for (const [i, block] of walk.blocks.entries()) yield* Block2.add(`Block${i}`, block)
    return { walker: yield* Walker2.add("Walker", walk) }
  })
}) {}
class Block3 extends Node.Service<Block3>()("Block3", {
  make: ({ x, y, w, h, d = 24 }: Block) => Effect.as(Space.Body3D.make(Space.Body.fixed({ shape: Space.Shape.box(w, h, d) }), { x, y, z: 0 }), {})
}) {}
class Walker3 extends Node.Service<Walker3>()("Walker3", {
  make: Effect.fnUntraced(function*({ speed, way = 0, shape = "capsule", step, snap }: Walk) {
    const body = yield* Space.Body3D.make(Space.Body.kinematic({
      shape: shape === "box" ? Space.Shape.box(0.6, 1.4, 0.6) : Space.Shape.capsule(0.8, 0.3)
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
    for (const [i, block] of walk.blocks.entries()) yield* Block3.add(`Block${i}`, block)
    return { walker: yield* Walker3.add("Walker", walk) }
  })
}) {}

/** Where it is, and what it met, after so many ticks in the plane. */
const plane = (walk: Walk, ticks: number) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Plane), { props: walk })
  story.tick(ticks)
  return story.read(({ walker }) => walker)
}).pipe(Effect.scoped, Effect.provide(Rapier2D.layer)))
/** The part of its way that it went in space, and on how many ticks it was slower. */
const space = (walk: Walk, ticks: number) => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Yard), { props: walk }), { speed, way = 0 } = walk
  story.tick(ticks)
  const { at: { x, z }, slow } = story.read(({ walker }) => walker)
  return { x, z, part: (x * Scalar.cos(way) + z * Scalar.sin(way)) / (speed * ticks / 60), slow }
}).pipe(Effect.scoped, Effect.provide(Rapier3D.layer)))

describe("a character that presses on a flat floor", () => {
  it("goes as far as it is told in the plane, and meets no wall", async () => {
    for (const blocks of [whole, tiles]) for (const shape of ["capsule", "box"] as const) for (const speed of [0.5, 3, -3, 6]) {
      const ticks = 180, { at, slow, walls, floors, stands } = await plane({ blocks, shape, speed }, ticks), told = `${shape} at ${speed} on ${blocks.length}`
      expect(Math.abs(at.x / (speed * ticks / 60) - 1), told).toBeLessThan(0.01)
      expect({ slow, walls, stands }, told).toEqual({ slow: 0, walls: 0, stands: true })
      expect(floors, told).toBeGreaterThan(ticks / 4)
      expect(at.y, told).toBeCloseTo(0.71, 1)
    }
  })

  it("goes as far in space", async () => {
    let slowest = 1, late = 0
    for (const blocks of [whole, tiles]) for (const shape of ["capsule", "box"] as const) for (const speed of [0.5, 3]) for (const way of [0, 0.7, 2]) {
      const { part, slow } = await space({ blocks, shape, speed, way }, 180)
      slowest = Math.min(slowest, part)
      late += slow
    }
    expect(slowest).toBeGreaterThan(0.99)
    // Of 4,320 ticks. The solver is less exact in space, and without the second look at the floor these are dozens.
    expect(late).toBeLessThan(5)
  })
})

it("a wall still stops it, and is named", async () => {
  const { at, walls } = await plane({ blocks: [...whole, { x: 3, y: 2, w: 1, h: 6 }], speed: 3 }, 180)
  // The face of the wall is at 2.5.
  expect(at.x).toBeCloseTo(2.19, 2)
  expect(walls).toBeGreaterThan(120)
})

it("climbs a step that it stands at, and not one that is too high", async () => {
  const climb = (h: number, shape: "capsule" | "box") => plane({ blocks: [...whole, { x: 8, y: h / 2, w: 10, h }], speed: 3, shape, step: { height: 0.25, width: 0.15 } }, 120)
  for (const shape of ["capsule", "box"] as const) {
    expect((await climb(0.2, shape)).at.x, shape).toBeGreaterThan(5.7)
    expect((await climb(0.3, shape)).at.x, shape).toBeLessThan(3)
  }
})

it("does not get into a large step that is too high to climb", async () => {
  // Rapier's own cast may miss the face of a block of this size. These are walks where only a second try would miss it.
  const floor = { x: 0, y: -0.5, w: 80, h: 1, d: 80 }, step = { height: 0.3, width: 0.2 }
  for (const [h, d, speed, way] of [[0.33, 80, 2, 0.25], [0.34, 80, 4, 0.7], [0.33, 80, 2, 0.52], [0.33, 40, 2, 0.61]] as const) {
    const { x } = await space({ blocks: [floor, { x: 7, y: h / 2, w: 10, h, d }], step, snap: 0.1, speed, way }, 200)
    // The face is at 2, and the character is 0.3 wide on each side.
    expect(x, `${h} high, at ${speed} to ${way}`).toBeLessThan(1.7)
  }
})

it("keeps its speed when it lands", async () => {
  for (let i = 0; i < 40; i++) {
    const { slow } = await plane({ blocks: whole, speed: 3, y: 1 + i / 97 }, 60)
    expect(slow, `from ${1 + i / 97}`).toBe(0)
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

it("does not help it up a slope, or hold it on one that is too steep", async () => {
  const slope = (degrees: number) => ({ x: 0, y: -0.5 / Scalar.cos(Scalar.radians(degrees)), w: 60, h: 1, angle: Scalar.radians(degrees) })
  // Uphill it presses against the slope, which costs it some of its way, as it always did.
  expect((await plane({ blocks: [slope(15)], speed: 3 }, 180)).at.x).toBeCloseTo(8.73, 1)
  expect((await plane({ blocks: [slope(55)], speed: 3 }, 180)).at.x).toBeLessThan(0.3)
  expect((await plane({ blocks: [slope(55)], speed: 0 }, 180)).at.x).toBeLessThan(-1)
})

it("stops at what it meets first when it may not slide", async () => {
  expect((await plane({ blocks: whole, speed: 3, slide: false }, 60)).at.x).toBeLessThan(1)
})
