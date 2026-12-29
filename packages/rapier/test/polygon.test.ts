import Rapier from "@dimforge/rapier2d-compat"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Node, Player, Session } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import type { Vec2 } from "arcadekit/math"
import { Body, Body2D, Physics2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { type EngineLayer, engines } from "./engines.ts"
import { Hands, rollsBackAlike } from "../../arcadekit/test/fixtures/shared/rollback.ts"

type Points = readonly Vec2.Vec2[]
const outline = (...points: readonly (readonly [number, number])[]): Points => points.map(([x, y]) => ({ x, y }))
const wheel = (count: number, radius: (index: number) => number = () => 1): Points => Array.from({ length: count }, (_, i) => ({
  x: radius(i) * Math.cos(i / count * 2 * Math.PI), y: radius(i) * Math.sin(i / count * 2 * Math.PI)
}))
/** An L of area 3, with its notch at the top right. */
const corner = outline([0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2])
const square = outline([-0.5, 0], [0.5, 0], [0.5, 1], [-0.5, 1])
/** The same square, with a point in the middle of its base. So it is cut into triangles. */
const cut = outline([-0.5, 0], [0, 0], [0.5, 0], [0.5, 1], [-0.5, 1])
/** Flat ground from x = -30 to 30 with its top at 0, cut into triangles that have an edge at every metre. */
const ground = outline([-30, -3], [0, -1], [30, -3], ...Array.from({ length: 61 }, (_, i) => [30 - i, 0] as const))

const area = (points: Points) => Math.abs(points.reduce((sum, a, i) => {
  const b = points[(i + 1) % points.length]!
  return sum + a.x * b.y - a.y * b.x
}, 0)) / 2

/** Random points in an order that does not cross itself: as long as two sides cross, turn the way between them around. */
function tangle(next: () => number): Points {
  const p = Array.from({ length: 4 + Math.floor(next() * 12) }, () => ({ x: next() * 4 - 1, y: next() * 4 - 1 })), n = p.length
  const side = (a: Vec2.Vec2, b: Vec2.Vec2, c: Vec2.Vec2) => (b.x - a.x) * (c.y - a.y) > (b.y - a.y) * (c.x - a.x)
  for (let again = true; again;) {
    again = false
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n - (i ? 0 : 1); j++) {
      const a = p[i]!, b = p[i + 1]!, c = p[j]!, d = p[(j + 1) % n]!
      if (side(a, b, c) === side(a, b, d) || side(c, d, a) === side(c, d, b)) continue
      p.splice(i + 1, j - i, ...p.slice(i + 1, j + 1).reverse())
      again = true
    }
  }
  return p
}
function dice(seed: number) {
  let state = seed
  return () => (state = state * 48271 % 2147483647) / 2147483647
}

const weightless = Physics2D.define({ gravity: { x: 0, y: 0 } }), earth = Physics2D.define()
const run = <A>(layer: EngineLayer, effect: Effect.Effect<A, unknown, Physics2D.Engine>) => Effect.runPromise(effect.pipe(Effect.provide(layer)))
/** A game that is one world of these bodies. */
const arena = (physics: Physics2D.Definition, ...bodies: readonly ReturnType<typeof Body.at>[]) => Node.simulation(
  Node.Service<{ readonly Arena: true }>()("Arena", {
    make: () => Effect.map(World.add("World", World.define(physics), world => {
      for (const body of bodies) world.spawn(Body.prefab, body)
    }), held => held.view)
  })
)
const inspect = Query.make({ read: Body.parts })
/** Tick such a game. The rows are its bodies, in the order they are given in. */
const play = Effect.fnUntraced(function*(physics: Physics2D.Definition, ticks: number, ...bodies: readonly ReturnType<typeof Body.at>[]) {
  const session = yield* Session.run(arena(physics, ...bodies))
  for (let i = 0; i < ticks; i++) yield* session.tick()
  const world = session.read(view => view)
  return { rows: world.rows(inspect), frame: world.resource(physics.frame) }
})

describe("a polygon", () => {
  it.each(engines)("weighs its area, also with notches, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    const next = dice(7), outlines = [
      corner, corner.toReversed(), ground, wheel(3), wheel(8), wheel(179), wheel(180), wheel(181), wheel(240), wheel(1024), wheel(32, () => 5e-4),
      wheel(10, i => i % 2 ? 0.3 : 1), ...Array.from({ length: 1000 }, () => tangle(next))
    ]
    const { rows } = yield* play(weightless, 1, ...outlines.map((points, i) => ({
      ...Body.at(Body.dynamic({ shape: Shape.polygon(points), groups: 0 }), { x: i % 40 * 100, y: i }), impulse: { x: area(points), y: 0, angular: 0 }
    })))
    rows.forEach(({ velocity }, i) => expect(velocity.x, `outline ${i}`).toBeCloseTo(1, 4))
  })))

  it.each(engines)("turns around the middle of its mass, as fast as a box of its size, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    // The middle of an L, and its moment of inertia about it, are known.
    const bodies = [[square, { x: 0, y: 0.5 }, 1 / 6], [cut, { x: 0, y: 0.5 }, 1 / 6], [corner, { x: 5 / 6, y: 5 / 6 }, 11 / 6]] as const
    const { rows } = yield* play(weightless, 30, ...bodies.map(([points], i) => ({
      ...Body.at(Body.dynamic({ shape: Shape.polygon(points), density: 2 }), { x: i * 10, y: 0 }), impulse: { x: 0, y: 0, angular: 1 }
    })))
    rows.forEach(({ pose, velocity }, i) => {
      const [, middle, inertia] = bodies[i]!, c = Math.cos(pose.angle), s = Math.sin(pose.angle)
      expect(velocity.angular * inertia * 2, `body ${i}`).toBeCloseTo(1, 4)
      expect(pose.x - i * 10 + c * middle.x - s * middle.y, `body ${i}`).toBeCloseTo(middle.x, 3)
      expect(pose.y + s * middle.x + c * middle.y, `body ${i}`).toBeCloseTo(middle.y, 3)
    })
  })))

  it.each(engines)("is empty in its notch, and solid beside it, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    const { frame } = yield* play(weightless, 1, Body.at(Body.fixed({ shape: Shape.polygon(corner) }), { x: 0, y: 0 }))
    expect(frame.point({ x: 1.5, y: 1.5 })).toHaveLength(0)
    expect(frame.overlap(Shape.box(0.9, 0.9), { x: 1.5, y: 1.5 })).toHaveLength(0)
    for (const at of [{ x: 0.5, y: 1.5 }, { x: 1.5, y: 0.5 }, { x: 0.5, y: 0.5 }]) expect(frame.point(at)).toHaveLength(1)
    // Down into the notch, onto its floor.
    const ray = Option.getOrThrow(frame.raycast({ x: 1.5, y: 5 }, { x: 0, y: -1 }, 10))
    expect([ray.normal.x, ray.normal.y]).toEqual([0, 1])
    expect(ray.distance).toBeCloseTo(4, 5)
    expect(Option.getOrThrow(frame.castShape(Shape.circle(0.25), { x: 1.5, y: 5 }, { x: 0, y: -1 }, 10)).distance).toBeCloseTo(3.75, 4)
    // As the shape that is asked with, over a point of the body.
    expect(frame.overlap(Shape.polygon(corner), { x: 0.9, y: 0.9 })).toHaveLength(1)
    expect(frame.overlap(Shape.polygon(corner), { x: -1.1, y: -1.1 })).toHaveLength(0)
  })))

  it.each(engines)("rests on the ground as a box does, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    const floor = Body.at(Body.fixed({ shape: Shape.box(40, 1) }), { x: 0, y: -0.5 })
    const { rows: [, box, square, notched] } = yield* play(earth, 120, floor,
      Body.at(Body.dynamic({ shape: Shape.box(1, 1) }), { x: -5, y: 1 }),
      Body.at(Body.dynamic({ shape: Shape.polygon(outline([-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5])) }), { x: 0, y: 1 }),
      Body.at(Body.dynamic({ shape: Shape.polygon(corner) }), { x: 5, y: 0.5 }))
    expect(square!.pose.y).toBeCloseTo(box!.pose.y, 3)
    expect(notched!.pose.y).toBeCloseTo(0, 2)
    expect(notched!.pose.angle).toBeCloseTo(0, 2)
  })))

  it.each(engines)("slides on a floor without a jump, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    const floors = [Body.at(Body.fixed({ shape: Shape.box(80, 1), friction: 0 }), { x: 0, y: -0.5 }), Body.at(Body.fixed({ shape: Shape.polygon(ground), friction: 0 }), { x: 0, y: 0 })]
    for (const [f, floor] of floors.entries()) for (const [p, points] of [cut, corner].entries()) for (const speed of [8, -8, 1]) {
      const session = yield* Session.run(arena(earth, floor, Body.at(Body.dynamic({ shape: Shape.polygon(points), friction: 0 }), { x: 0, y: 0, vx: speed })))
      for (let i = 0; i < 150; i++) {
        yield* session.tick()
        const { pose, velocity } = session.read(view => view).rows(inspect)[1]!, what = `floor ${f}, body ${p} at ${speed} in tick ${i}`
        expect(velocity.x / speed, what).toBeGreaterThan(0.99)
        expect(Math.abs(pose.y), what).toBeLessThan(0.02)
      }
    }
  })))

  it.each(engines)("has no seams for a body that slides over it, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
    for (const shape of [Shape.circle(0.5), Shape.box(1, 1)]) {
      const session = yield* Session.run(arena(earth, Body.at(Body.fixed({ shape: Shape.polygon(ground), friction: 0 }), { x: 0, y: 0 }),
        Body.at(Body.dynamic({ shape, friction: 0 }), { x: -25, y: 0.5, vx: 8 })))
      for (let i = 0; i < 300; i++) {
        yield* session.tick()
        const { pose, velocity } = session.read(view => view).rows(inspect)[1]!
        expect(velocity.x, `${shape.kind} in tick ${i}`).toBeGreaterThan(7.99)
        expect(Math.abs(pose.y - 0.5), `${shape.kind} in tick ${i}`).toBeLessThan(0.02)
      }
    }
  })))
})

class Ground extends Node.Service<Ground>()("Ground", {
  make: Effect.asVoid(Body2D.make(Body.fixed({ shape: Shape.polygon(ground) }), { x: 0, y: 0 }))
}) {}

/** Walks to the right, pressed to the ground, until a post stops it. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ points }: { readonly points: Points }) {
    const body = yield* Body2D.make(Body.kinematic({ shape: Shape.polygon(points) }), { x: -4, y: 0.02 })
    yield* Node.process(body.slide({ x: 3, y: -1 }))
    return body.pose.get
  })
}) {}
/** A post in the air, over the low part of the L. Its left face is at 2.75. */
class Post extends Node.Service<Post>()("Post", {
  make: Effect.asVoid(Body2D.make(Body.fixed({ shape: Shape.box(0.5, 0.5) }), { x: 3, y: 1.6 }))
}) {}
class Path extends Node.Service<Path>()("Path", {
  make: Effect.fnUntraced(function*({ points }: { readonly points: Points }) {
    yield* Ground.add("Ground")
    yield* Post.add("Post")
    return yield* Walker.add("Walker", { points })
  })
}) {}
it.each(engines)("walks with `slide` until its own outline meets a wall, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
  for (const [points, end] of [[corner, 1.75], [outline([0, 0], [2, 0], [2, 2], [0, 2]), 0.75]] as const) {
    const session = yield* Session.run(Node.simulation(Path), { props: { points } })
    for (let i = 0; i < 60; i++) yield* session.tick()
    // Three metres in a second, without a stop at a seam of the ground.
    expect(session.read(pose => pose).x).toBeCloseTo(-1, 3)
    for (let i = 0; i < 120; i++) yield* session.tick()
    expect(Math.abs(session.read(pose => pose).x - end)).toBeLessThan(0.03)
  }
})))

class Reach extends Node.Service<Reach>()("Reach", { make: () => Body2D.area({ shape: Shape.polygon(corner) }) }) {}
class Marble extends Node.Service<Marble>()("Marble", {
  make: ({ x, y }: Vec2.Vec2) => Effect.asVoid(Body2D.make(Body.dynamic({ shape: Shape.circle(0.1), gravityScale: 0 }), { x, y, vx: -1 }))
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.gen(function*() {
    const reach = yield* Reach.add("Reach"), entered = yield* Node.state(0)
    yield* Node.connect(reach.entered, () => entered.update(n => n + 1))
    yield* Marble.add("Marble", { x: 1.8, y: 1.5 })
    return entered.get
  })
}) {}
it.each(engines)("notices as an area only what is in its outline, and once, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Table))
  // Through the notch, from 1.8 to 1.3.
  for (let i = 0; i < 30; i++) yield* session.tick()
  expect(session.read(entered => entered)).toBe(0)
  for (let i = 0; i < 60; i++) yield* session.tick()
  expect(session.read(entered => entered)).toBe(1)
})))

const star = Shape.polygon(wheel(10, i => i % 2 ? 0.3 : 0.8))
const hills = Shape.polygon(outline([-30, -3], [30, -3], ...Array.from({ length: 61 }, (_, i) => [30 - i, Math.sin(i) / 2] as const)))
interface Scene { readonly ground: Shape.Shape; readonly thing: Shape.Shape }
class Land extends Node.Service<Land>()("Land", {
  make: ({ ground }: Pick<Scene, "ground">) => Effect.asVoid(Body2D.make(Body.fixed({ shape: ground }), { x: 0, y: 0 }))
}) {}
class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ index, thing }: { readonly index: number } & Pick<Scene, "thing">) {
    const body = yield* Body2D.make(Body.dynamic({ shape: thing }), { x: index % 4 * 1.2 - 2, y: 2 + Math.floor(index / 4) * 1.5, angular: 1 })
    if (index === 0) yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => body.push({ x: 1, y: 5 }))
  })
}) {}
const scene = ({ ground, thing }: Scene) => Node.simulation(Node.Service<{ readonly Scene: true }>()("Scene", {
  make: () => Effect.gen(function*() {
    yield* Land.add("Land", { ground })
    for (let index = 0; index < 16; index++) yield* Thing.add(`Thing${index}`, { index, thing })
  })
}), { input: [Hands] })
describe("a match that rolled back has the checkpoints of one that never did", () => {
  it.each(engines)("with boxes on hills, on $name", ({ layer }) => run(layer, rollsBackAlike(scene({ ground: hills, thing: Shape.box(1, 1) }))))
  it.each(engines)("with stars on a box, on $name", ({ layer }) => run(layer, rollsBackAlike(scene({ ground: Shape.box(60, 1), thing: star }))))
})

it("a world that goes on from its bytes leaves nothing to the garbage collector, which may be late", () => run(Rapier2D.layer, Effect.gen(function*() {
  const frees: (() => number)[] = [], { fromRaw } = Rapier.World
  const load = vi.spyOn(Rapier.World, "fromRaw").mockImplementation(raw => {
    const free = vi.spyOn(raw, "free")
    frees.push(() => free.mock.calls.length)
    return fromRaw(raw)
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => load.mockRestore()))
  yield* play(earth, 20, Body.at(Body.dynamic({ shape: Shape.polygon(cut) }), { x: 0, y: 1 }))
  expect(frees.length).toBeGreaterThan(18)
  expect(frees.every(count => count() === 1)).toBe(true)
}).pipe(Effect.scoped)))

it.each(engines)("is the same body after JSON, which has no -0, on $name", ({ layer }) => run(layer, Effect.gen(function*() {
  const box = [{ x: -0, y: -0 }, { x: 2, y: -0 }, { x: 2, y: 1 }, { x: -0, y: 1 }]
  for (const points of [box, [...box.slice(0, 3), { x: 1, y: 1 }, { x: 1, y: 0.5 }, { x: -0, y: 0.5 }]]) {
    const shape = Shape.polygon(points)
    const [live, read] = yield* Effect.forEach([shape, JSON.parse(JSON.stringify(shape)) as typeof shape], shape => Effect.gen(function*() {
      const session = yield* Session.run(Node.simulation(Node.Service<{ readonly Lone: true }>()("Lone", {
        make: () => Effect.asVoid(Body2D.make(Body.dynamic({ shape }), { x: 0, y: 0 }))
      })))
      for (let i = 0; i < 5; i++) yield* session.tick()
      return session.checkpoint()
    }))
    expect(live === read).toBe(true)
  }
})))
