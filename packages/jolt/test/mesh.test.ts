import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Session } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { rollsBackAlike } from "../../arcadekit/test/fixtures/shared/rollback.ts"
import { block, earth, play, run, scene, weightless } from "./solids.ts"

/** Squares of two triangles on the plane of x and z, `cells` on each side, at a height. They face up, or down. */
function sheet({ size, cells, height = () => 0, faces = "up" }: {
  readonly size: number
  readonly cells: number
  readonly height?: (x: number, z: number) => number
  readonly faces?: "up" | "down"
}) {
  const vertices: number[] = [], triangles: number[] = [], at = (i: number) => (i / cells - 0.5) * size
  for (let i = 0; i <= cells; i++) for (let j = 0; j <= cells; j++) vertices.push(at(i), height(at(i), at(j)), at(j))
  for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
    const a = i * (cells + 1) + j, b = a + 1, c = a + cells + 1, d = c + 1
    triangles.push(...faces === "up" ? [a, b, c, b, d, c] : [a, c, b, b, c, d])
  }
  return Shape.mesh({ vertices, triangles })
}
const hills = sheet({ size: 24, cells: 16, height: (x, z) => 0.4 * Math.sin(x) + 0.3 * Math.cos(z) })
const solids: readonly Shape.Solid[] = [
  Shape.sphere(0.4), Shape.box(0.8, 0.8, 0.8), Shape.capsule(0.6, 0.4), Shape.cylinder(0.8, 0.4), Shape.hull(block(0.8, 0.8, 0.8)),
  Shape.compound([{ shape: Shape.box(0.8, 0.8, 0.8) }, { shape: Shape.hull(block(0.8, 0.8, 0.8)), position: Vec3.unitX }])
]

describe("a mesh", () => {
  it.each(["up", "down"] as const)("holds every solid when its triangles face %s, and lets it slide over their edges", faces => run(Effect.gen(function*() {
    const floor = Body.at(Body.fixed({ shape: sheet({ size: 60, cells: 40, faces }), friction: 0 }), Vec3.zero)
    for (const vx of [0, 6]) {
      const { rows } = yield* play(earth, 120, floor, ...solids.map((shape, i) =>
        Body.at(Body.dynamic({ shape, friction: 0 }), { x: -14.3, y: shape.kind === "capsule" ? 0.7 : 0.4, z: i * 3 - 8.2, vx })))
      rows.slice(1).forEach(({ pose, velocity }, i) => {
        expect(velocity.x, `solid ${i} at ${vx}`).toBeCloseTo(vx, 1)
        expect(pose.y, `solid ${i} at ${vx}`).toBeCloseTo(i === 2 ? 0.7 : 0.4, 1)
      })
    }
  })))

  it("stops a ball that falls fast", () => run(Effect.gen(function*() {
    const { rows } = yield* play(earth, 60, Body.at(Body.fixed({ shape: hills }), Vec3.zero),
      ...[20, 80].map((speed, i) => Body.at(Body.dynamic({ shape: Shape.sphere(0.3) }), { x: i * 3, y: 6, z: 0, vy: -speed })))
    for (const { pose } of rows.slice(1)) expect(pose.y).toBeGreaterThan(-0.5)
  })))

  it("answers questions with its surface, from both sides", () => run(Effect.gen(function*() {
    const { frame } = yield* play(weightless, 1, Body.at(Body.fixed({ shape: sheet({ size: 10, cells: 4 }) }), { x: 0, y: 2, z: 0 }))
    for (const [y, down] of [[5, -1], [-1, 1]] as const) {
      const ray = Option.getOrThrow(frame.raycast({ x: 1, y, z: 0.5 }, { x: 0, y: down, z: 0 }, 10))
      expect(ray.distance).toBeCloseTo(3, 5)
      expect(ray.normal.y).toBeCloseTo(-down, 5)
      expect(Option.getOrThrow(frame.castShape(Shape.sphere(1), { x: 1, y, z: 0.5 }, { x: 0, y: down, z: 0 }, 10)).distance).toBeCloseTo(2, 3)
    }
    expect(frame.overlap(Shape.sphere(0.5), { x: 1, y: 2.3, z: 0.5 })).toHaveLength(1)
    expect(frame.overlap(Shape.sphere(0.5), { x: 1, y: 1, z: 0.5 })).toHaveLength(0)
    expect(frame.point({ x: 1, y: 1.9, z: 0.5 })).toHaveLength(0)
  })))

  it("carries what stands on it when it moves", () => run(Effect.gen(function*() {
    const { rows: [lift, box] } = yield* play(earth, 60, Body.at(Body.kinematic({ shape: sheet({ size: 6, cells: 4 }) }), { x: 0, y: 0, z: 0, vy: 1, vx: 1 }),
      Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x: 0, y: 0.5, z: 0, vy: 1, vx: 1 }))
    expect(lift!.pose.y).toBeCloseTo(1, 3)
    expect(box!.pose.y).toBeCloseTo(1.5, 1)
    expect(box!.pose.x).toBeCloseTo(1, 1)
  })))
})

it("turns around its place", () => run(Effect.gen(function*() {
  const place = { x: 3, y: 1, z: -2 }, { rows } = yield* play(earth, 120, Body.at(Body.kinematic({ shape: hills }), { ...place, angular: Vec3.unitY }))
  expect(Vec3.distance(rows[0]!.pose, place)).toBeLessThan(1e-3)
  expect(rows[0]!.pose.qy).toBeCloseTo(Math.sin(1), 2)
})))

interface Walk { readonly ground: Body.Definition; readonly walker: Body.Definition; readonly velocity: Vec3.Vec3 }
class Land extends Node.Service<Land>()("Land", {
  make: ({ ground }: { readonly ground: Body.Definition }) => Effect.asVoid(Body3D.make(ground, Vec3.zero))
}) {}
class Lift extends Node.Service<Lift>()("Lift", {
  make: () => Effect.asVoid(Body3D.make(Body.kinematic({ shape: sheet({ size: 24, cells: 12, height: () => 0.1 }) }), { x: 0, y: 0, z: 0, vx: 0.3 }))
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ walker, velocity }: Omit<Walk, "ground">) {
    const body = yield* Body3D.make(walker, { x: 0, y: 1, z: 0 })
    yield* Node.process(body.slide(velocity, { step: { height: 0.3, width: 0.1 } }))
    return body.pose.get
  })
}) {}
class Trail extends Node.Service<Trail>()("Trail", {
  make: Effect.fnUntraced(function*({ ground, ...walk }: Walk) {
    yield* Land.add("Land", { ground })
    return yield* Walker.add("Walker", walk)
  })
}) {}
const walk = Effect.fnUntraced(function*(walk: Walk) {
  const session = yield* Session.run(Node.simulation(Trail), { props: walk })
  for (let i = 0; i < 180; i++) yield* session.tick()
  return session.read(pose => pose)
})

describe("`slide`", () => {
  it("walks over a mesh", () => run(Effect.gen(function*() {
    const slope = sheet({ size: 24, cells: 16, height: x => x / 4 }), walker = Body.kinematic({ shape: Shape.capsule(1, 0.4) })
    const { x, y } = yield* walk({ ground: Body.fixed({ shape: slope }), walker, velocity: { x: 2, y: -2, z: 0 } })
    expect(x).toBeGreaterThan(4)
    // The round end stands off a slope by a little more than its radius.
    expect(y - x / 4 - 0.5).toBeCloseTo(0.4 * Math.sqrt(17 / 16), 1)
  })))

  it("does not move a mesh", () => run(Effect.gen(function*() {
    const walker = Body.kinematic({ shape: sheet({ size: 2, cells: 1 }) })
    const exit = yield* Effect.exit(walk({ ground: Body.fixed({ shape: Shape.box(1, 1, 1) }), walker, velocity: Vec3.unitX }))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("A mesh is a surface without an inside, so it cannot slide")
  })))
})

describe("a match that rolled back has the checkpoints of one that never did", () => {
  const rock = Shape.hull(block(0.8, 0.8, 0.8)), hammer = Shape.compound([{ shape: Shape.cylinder(1, 0.1) }, { shape: rock, position: Vec3.scale(Vec3.unitY, 0.4) }])
  it.each([["rocks", rock], ["hammers", hammer]] as const)("with %s on hills", (_, thing) =>
    run(rollsBackAlike(scene({ thing, ground: Body.fixed({ shape: hills }) }))))
  it("with rocks on hills that turn", () => run(rollsBackAlike(scene({ thing: rock, ground: Body.kinematic({ shape: hills }) }))))
})

it.each<[string, (mesh: Shape.Mesh) => unknown, string]>([
  ["is dynamic", shape => ({ kind: "dynamic", shape }), "so it has no mass"],
  ["is a sensor", shape => ({ kind: "kinematic", shape, sensor: true }), "so nothing can be in it"],
  ["is a part of a compound", shape => ({ kind: "fixed", shape: { kind: "compound", parts: [{ shape }] } }), "SchemaError"]
])("breaks one game only when a mesh written by hand %s", (_, body, message) => run(Effect.gen(function*() {
  const other = yield* Session.run(scene({ thing: Shape.sphere(0.4), ground: Body.fixed({ shape: hills }) }))
  yield* other.tick()
  // What a caller without types can do. The cast is the mistake under test.
  const ground = body(hills) as Body.Definition
  const exit = yield* Effect.exit(walk({ ground, walker: Body.kinematic({ shape: Shape.sphere(1) }), velocity: Vec3.unitX }))
  expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain(message)
  yield* other.tick()
})))

it("breaks one game only when a mesh written by hand names a vertex it lacks", () => run(Effect.gen(function*() {
  const other = yield* Session.run(scene({ thing: Shape.sphere(0.4), ground: Body.fixed({ shape: hills }) }))
  yield* other.tick()
  const { vertices } = Shape.mesh({ vertices: [0, 0, 0, 1, 0, 0, 0, 0, 1], triangles: [0, 1, 2] })
  const shape: Shape.Mesh = { kind: "mesh", vertices, triangles: Shape.mesh({ vertices: Array(30).fill(0), triangles: [0, 1, 9] }).triangles }
  const exit = yield* Effect.exit(walk({ ground: { kind: "fixed", shape }, walker: Body.kinematic({ shape: Shape.sphere(1) }), velocity: Vec3.unitX }))
  expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("Triangle 0 of the mesh names vertex 9, and there are 3")
  yield* other.tick()
})))

it("goes on the same way where two meshes cross and one of them moves", () => run(Effect.gen(function*() {
  const Cross = Node.simulation(Node.Service<{ readonly Cross: true }>()("Cross", {
    make: () => Effect.gen(function*() {
      yield* Land.add("Land", { ground: Body.fixed({ shape: hills }) })
      yield* Lift.add("Lift")
    })
  }))
  const live = yield* Story.simulate(Cross), again = yield* Story.simulate(Cross)
  for (let i = 0; i < 20; i++) {
    again.restore(live.checkpoint())
    live.tick()
    again.tick()
    expect(again.checkpoint() === live.checkpoint(), `tick ${i}`).toBe(true)
  }
}).pipe(Effect.scoped)))
