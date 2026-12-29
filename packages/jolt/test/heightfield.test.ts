import { Cause, Effect, Exit, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Player, Session } from "arcadekit"
import { Noise, Quat, Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Hands, rollsBackAlike } from "../../arcadekit/test/fixtures/shared/rollback.ts"
import { rowsOf, Scene, settings, withSolver } from "./scene.ts"
import { block, earth, play, run, scene, weightless } from "./solids.ts"

const height = (x: number, z: number) => 2 * Noise.simplex(7, { size: 12, octaves: 3 }, x, z)
const hills = Shape.heightfield({ cell: 1, columns: 30, rows: 24, height })
const on = (ground: Shape.Heightfield, x: number, z: number) => Option.getOrThrow(Shape.groundAt(ground, { x, z }))

describe("a heightfield", () => {
  it("is touched where `groundAt` says, also when the body is moved and turned", () => run(Effect.gen(function*() {
    const at = { x: 4, y: 3, z: -7 }, rotation = Quat.fromAxisAngle(Vec3.normalize({ x: 1, y: 2, z: 0.5 }), 0.4)
    const { frame } = yield* play(weightless, 1, Body.at(Body.fixed({ shape: hills }), { ...at, rotation }))
    const down = Quat.rotate(rotation, { x: 0, y: -1, z: 0 })
    for (let i = 0; i < 200; i++) {
      const x = (i * 7.3137) % 29 - 14.5123, z = (i * 3.7711) % 23 - 11.5371, from = Vec3.add(at, Quat.rotate(rotation, { x, y: 10, z }))
      const hit = Option.getOrThrow(frame.raycast(from, down, 30)), { height, normal } = on(hills, x, z)
      expect(10 - hit.distance).toBeCloseTo(height, 3)
      expect(Vec3.distance(hit.normal, Quat.rotate(rotation, normal))).toBeLessThan(1e-3)
    }
  })))
  it("answers questions with its surface, from both sides", () => run(Effect.gen(function*() {
    const [{ frame }, { frame: mesh }] = yield* Effect.all([
      play(weightless, 1, Body.at(Body.fixed({ shape: hills }), Vec3.zero)), play(weightless, 1, Body.at(Body.fixed({ shape: Shape.mesh(Shape.read(hills)) }), Vec3.zero))
    ]), x = 2.3, z = 1.6, { height } = on(hills, x, z)
    expect(Option.getOrThrow(frame.raycast({ x, y: -20, z }, Vec3.unitY, 40)).point.y).toBeCloseTo(height, 3)
    const [falls, falling] = [frame, mesh].map(of => Option.getOrThrow(of.castShape(Shape.sphere(0.5), { x, y: 20, z }, { x: 0, y: -1, z: 0 }, 40)).distance)
    expect(falls).toBeCloseTo(falling!, 3)
    expect(frame.overlap(Shape.sphere(0.5), { x, y: height + 0.2, z })).toHaveLength(1)
    for (const y of [height - 0.1, height - 5, height + 0.1]) expect(frame.point({ x, y, z })).toHaveLength(0)
  })))
  it("shows its triangles to the inspector, also when it is turned", () => withSolver(solver => {
    const world = settings(), small = Shape.heightfield({ cell: 1, columns: 4, rows: 3, height: (x, z) => x * z / 2 })
    for (const rotation of [Quat.identity, Quat.fromAxisAngle(Vec3.unitY, 0.5), Quat.fromAxisAngle(Vec3.unitX, 0.5)]) {
      const [corners, expected] = [small, Shape.mesh(Shape.read(small))].map(shape => {
        const scene = new Scene()
        scene.spawn(Body.fixed({ shape }), { x: 1, y: 2, z: 3, rotation })
        const lines = solver.restore(world, solver.step(world, undefined, rowsOf(scene.rows), 1 / 60)).lines()
        return new Set(Array.from({ length: lines.length / 3 }, (_, i) => [...lines.slice(i * 3, i * 3 + 3)].map(n => Math.round(n * 100) + 0).join()))
      })
      expect(expected!.size).toBe(20)
      expect(corners).toEqual(expected)
    }
  }))
  it("lets things fall into a hole, and holds them beside it", () => run(Effect.gen(function*() {
    const pit = Shape.heightfield({ cell: 1, columns: 20, rows: 20, height: (x, z) => Math.abs(x) < 2 && Math.abs(z) < 2 ? null : 0 })
    const { rows } = yield* play(earth, 120, Body.at(Body.fixed({ shape: pit }), Vec3.zero),
      ...[0, 5].map(x => Body.at(Body.dynamic({ shape: Shape.box(0.6, 0.6, 0.6) }), { x, y: 1, z: 0 })))
    expect(rows[1]!.pose.y).toBeLessThan(-5)
    expect(rows[2]!.pose.y).toBeCloseTo(0.3, 1)
    expect(Option.isNone(Shape.groundAt(pit, Vec3.zero)) && Option.isNone(Shape.groundAt(pit, { x: 11, z: 0 }))).toBe(true)
  })))
  it("carries what stands on it when it moves", () => run(Effect.gen(function*() {
    const deck = Shape.heightfield({ cell: 1, columns: 8, rows: 8, height: () => 0 })
    const { rows: [lift, box] } = yield* play(earth, 60, Body.at(Body.kinematic({ shape: deck }), { x: 0, y: 0, z: 0, vy: 1, vx: 1 }),
      Body.at(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x: 0, y: 0.5, z: 0, vy: 1, vx: 1 }))
    expect(lift!.pose.y).toBeCloseTo(1, 3)
    expect(box!.pose.y).toBeCloseTo(1.5, 1)
  })))
})

class Land extends Node.Service<Land>()("Land", {
  make: Effect.fnUntraced(function*() {
    const body = yield* Body3D.make(Body.fixed({ shape: hills }), Vec3.zero), ticks = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* ticks.update(n => n + 1)
      if ((yield* ticks.get) !== 200) return
      yield* body.definition.set(Body.fixed({ shape: Shape.sculpt(hills, (h, x, z) => h! - (Math.abs(x) < 3 && Math.abs(z) < 3 ? 2 : 0)) }))
    }))
  })
}) {}
class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.gen(function*() { return (yield* Body3D.make(Body.dynamic({ shape: Shape.box(1, 1, 1) }), { x: 0, y: on(hills, 0, 0).height + 1, z: 0 })).pose.get })
}) {}
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(Body.kinematic({ shape: Shape.capsule(1, 0.4) }), { x: -12, y: on(hills, -12, 5).height + 1.2, z: 5 })
    yield* Node.process(body.slide({ x: 3, y: -5, z: 0 }, { snap: 0.2 }))
    return body.pose.get
  })
}) {}
const Hike = Node.simulation(Node.Service<{ readonly Hike: true }>()("Hike", {
  make: () => Effect.gen(function*() {
    yield* Land.add("Land")
    return { crate: yield* Crate.add("Crate"), walker: yield* Walker.add("Walker") }
  })
}))

it("wakes what sleeps on it when it is dug away, and is walked on", () => run(Effect.gen(function*() {
  const story = yield* Story.simulate(Hike)
  story.tick(199)
  const { x, y, z } = story.read(({ walker }) => walker)
  expect(x).toBeCloseTo(-12 + 3 * 199 / 60, 0)
  expect(y - 0.9 - on(hills, x, z).height).toBeLessThan(0.15)
  const before = story.read(({ crate }) => crate).y
  story.tick(120)
  expect(story.read(({ crate }) => crate).y).toBeLessThan(before - 1.5)
}).pipe(Effect.scoped)))

describe("a match that rolled back has the checkpoints of one that never did", () => {
  const rock = Shape.hull(block(0.8, 0.8, 0.8))
  it("with rocks on hills", () => run(rollsBackAlike(scene({ thing: rock, ground: Body.fixed({ shape: hills }) }))))
  it("with rocks on hills that turn", () => run(rollsBackAlike(scene({ thing: rock, ground: Body.kinematic({ shape: hills }) }))))
})
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(Body.fixed({ shape: hills }), Vec3.zero)
    yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => Effect.gen(function*() {
      const { shape } = yield* body.definition.get
      if (shape.kind !== "heightfield") return
      yield* body.definition.set(Body.fixed({ shape: Shape.sculpt(shape, (h, x, z) => h! - Math.max(0, 0.3 - (x * x + z * z) / 30)) }))
    }))
  })
}) {}
it("goes on the same way after a rollback over the ticks in which it is dug", () => run(rollsBackAlike(Node.simulation(Node.Service<{ readonly Mine: true }>()("Mine", {
  make: () => Effect.gen(function*() {
    yield* Field.add("Field")
    yield* Crate.add("Crate")
  })
}), { input: [Hands] }))))
it("does not slide", () => run(Effect.gen(function*() {
  const Bad = Node.simulation(Node.Service<{ readonly Bad: true }>()("Bad", {
    make: () => Effect.gen(function*() {
      const body = yield* Body3D.make(Body.kinematic({ shape: hills }), Vec3.zero)
      yield* Node.process(body.slide(Vec3.unitX))
    })
  }))
  const session = yield* Session.run(Bad), exit = yield* Effect.exit(Effect.andThen(session.tick(), session.tick()))
  expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("A heightfield is a surface without an inside, so it cannot slide")
})))
