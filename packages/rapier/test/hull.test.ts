import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Player, Session } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Body3D, Physics3D, Shape } from "arcadekit/physics/3d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Hands, rollsBackAlike } from "./rollback.ts"

type Points = readonly Vec3.Vec3[]
const block = (width: number, height: number, depth: number): Points =>
  [-width / 2, width / 2].flatMap(x => [-height / 2, height / 2].flatMap(y => [-depth / 2, depth / 2].map(z => ({ x, y, z }))))
const moved = (points: Points, by: Vec3.Vec3) => points.map(p => Vec3.add(p, by))
/** A slope up along x, 2 long, 1 high and 1 deep. Its place is the low edge. */
const wedge = [0, 1].flatMap(z => [{ x: 0, y: 0, z }, { x: 2, y: 0, z }, { x: 2, y: 1, z }])
/** Eight sides around y, 1 high. */
const drum = [0, 1].flatMap(y => Array.from({ length: 8 }, (_, i) => ({ x: Math.cos(i * Math.PI / 4), y, z: Math.sin(i * Math.PI / 4) })))

const weightless = Physics3D.define({ gravity: { x: 0, y: 0, z: 0 } }), earth = Physics3D.define()
const inspect = Query.make({ read: Body.parts })
const run = <A>(effect: Effect.Effect<A, unknown, Physics3D.Engine>) => Effect.runPromise(effect.pipe(Effect.provide(Rapier3D.layer)))
/** Tick a game that is one world of these bodies. The rows are its bodies, in the order they are given in. */
const play = Effect.fnUntraced(function*(physics: Physics3D.Definition, ticks: number, ...bodies: readonly ReturnType<typeof Body.at>[]) {
  const session = yield* Session.run(Node.simulation(Node.Service<{ readonly Arena: true }>()("Arena", {
    make: () => Effect.map(World.add("World", World.define(physics), world => {
      for (const body of bodies) world.spawn(Body.prefab, body)
    }), held => held.view)
  })))
  for (let i = 0; i < ticks; i++) yield* session.tick()
  const world = session.read(view => view)
  return { rows: world.rows(inspect), frame: world.resource(physics.frame) }
})
const floor = Body.at(Body.fixed({ shape: Shape.box(80, 1, 80), friction: 0 }), { x: 0, y: -0.5, z: 0 })

describe("a hull", () => {
  it.each([0.03, 1, 200])("weighs and turns as the box with its corners, alone and in a compound, at a size of %d", size => run(Effect.gen(function*() {
    const at = (x: number, y: number, z: number) => ({ x: x * size, y: y * size, z: z * size })
    const solid = (points: Points) => Shape.hull(points.map(p => Vec3.scale(p, size)))
    const corners = block(1, 2, 3), off = { x: 3, y: 1, z: -2 }, quarter = Quat.fromAxisAngle(Vec3.unitZ, Math.PI / 2)
    const shapes: readonly (readonly [Shape.Shape, Vec3.Vec3])[] = [
      [Shape.box(size, 2 * size, 3 * size), Vec3.zero],
      [solid(corners), Vec3.zero],
      [solid([...corners, ...block(0.5, 1, 3), ...corners]), Vec3.zero],
      [solid(moved(corners, off)), off],
      [Shape.compound([{ shape: solid(block(2, 1, 3)), position: at(3, 1, -2), rotation: quarter }]), off],
      [Shape.compound([{ shape: solid(block(1, 1, 3)), position: at(0, 0.5, 0) }, { shape: Shape.box(size, size, 3 * size), position: at(0, -0.5, 0) }]), Vec3.zero]
    ]
    // 12 kg at a size of 1, and a twelfth of that times the squares of the other two sides.
    const mass = 12 * size ** 3, turn = size * size * mass / 12
    for (const angular of [{ x: 13, y: 0, z: 0 }, { x: 0, y: 10, z: 0 }, { x: 0, y: 0, z: 5 }]) {
      const { rows } = yield* play(weightless, 1, ...shapes.map(([shape], i) => ({
        ...Body.at(Body.dynamic({ shape, density: 2 }), { x: i * 20 * size, y: 0, z: 0 }),
        impulse: Body.motion({ x: 0, y: mass, z: 0 }, Vec3.scale(angular, turn))
      })))
      rows.forEach(({ velocity: v }, i) => {
        expect(v.angularX + v.angularY + v.angularZ, `shape ${i}`).toBeCloseTo(1, 3)
        expect(v.y, `shape ${i}`).toBeCloseTo(1, 4)
      })
    }
    // A body turns around the middle of its mass, also when its place is somewhere else.
    const { rows } = yield* play(weightless, 30, ...shapes.map(([shape], i) =>
      Body.at(Body.dynamic({ shape }), { x: i * 20 * size, y: 0, z: 0, angular: Vec3.unitZ })))
    rows.forEach(({ pose }, i) => {
      const off = shapes[i]![1], middle = Vec3.add(Vec3.scale(pose, 1 / size), Quat.rotate(Body.rotation(pose), off))
      expect(Vec3.distance(middle, Vec3.add(off, { x: i * 20, y: 0, z: 0 })), `shape ${i}`).toBeLessThan(2e-3)
    })
  })))

  it("weighs right when it is thin", () => run(Effect.gen(function*() {
    // A lens that is a tenth as thick and ten times as dense is as heavy.
    const lens = (thick: number) => Shape.hull(Array.from({ length: 24 }, (_, i) => {
      const y = 1 - (2 * i + 1) / 24, r = Math.sqrt(1 - y * y), a = i * 2.4
      return { x: r * Math.cos(a), y: y * thick, z: r * Math.sin(a) }
    }))
    const { rows } = yield* play(weightless, 1, ...[1, 0.1, 0.05, 0.03].map((thick, i) => ({
      ...Body.at(Body.dynamic({ shape: lens(thick), density: 1 / thick }), { x: i * 20, y: 0, z: 0 }), impulse: Body.motion({ x: 0, y: 3, z: 0 })
    })))
    for (const { velocity } of rows) expect(velocity.y / rows[0]!.velocity.y).toBeCloseTo(1, 4)
  })))

  it("weighs the same with corners that nearly coincide", () => run(Effect.gen(function*() {
    let seed = 7
    const near = () => ((seed = seed * 48271 % 2147483647) / 2147483647 - 0.5) * 2e-5
    const shapes = Array.from({ length: 100 }, (_, i) => Shape.hull(
      block(1, 0.2 + i / 100, 1).flatMap(({ x, y, z }) => [0, 1, 2].map(() => ({ x: x + near(), y: y + near(), z: z + near() })))))
    const { rows } = yield* play(weightless, 1, ...shapes.map((shape, i) => ({
      ...Body.at(Body.dynamic({ shape }), { x: i * 5, y: 0, z: 0 }), impulse: Body.motion({ x: 0, y: 0.2 + i / 100, z: 0 })
    })))
    rows.forEach(({ velocity }, i) => expect(velocity.y, `shape ${i}`).toBeCloseTo(1, 2))
  })))

  it("holds what is between its points, and nothing else", () => run(Effect.gen(function*() {
    const { frame } = yield* play(weightless, 1, Body.at(Body.fixed({ shape: Shape.hull(wedge) }), { x: 0, y: 0, z: 0 }))
    expect(frame.point({ x: 1.5, y: 0.5, z: 0.5 })).toHaveLength(1)
    expect(frame.point({ x: 0.5, y: 0.5, z: 0.5 })).toHaveLength(0)
    const ray = Option.getOrThrow(frame.raycast({ x: 1, y: 5, z: 0.5 }, { x: 0, y: -1, z: 0 }, 10))
    expect(ray.distance).toBeCloseTo(4.5, 5)
    expect(ray.normal.x / ray.normal.y).toBeCloseTo(-0.5, 5)
    expect(Option.getOrThrow(frame.castShape(Shape.hull(block(1, 1, 1)), { x: 5, y: 0.5, z: 0.5 }, { x: -1, y: 0, z: 0 }, 10)).distance).toBeCloseTo(2.5, 4)
    expect(frame.overlap(Shape.hull(drum), { x: 2.5, y: 0.2, z: 0.5 })).toHaveLength(1)
    expect(frame.overlap(Shape.hull(drum), { x: -1.1, y: 0.2, z: 0.5 })).toHaveLength(0)
  })))

  it("rests and slides on a floor as a box does", () => run(Effect.gen(function*() {
    const cube = block(1, 1, 1), shapes = [
      Shape.box(1, 1, 1), Shape.hull(cube), Shape.compound([{ shape: Shape.hull(cube) }, { shape: Shape.hull(cube), position: Vec3.unitX }])
    ]
    for (const vx of [0, 1, 8]) for (const ticks of [30, 200]) {
      const { rows } = yield* play(earth, ticks, floor, ...shapes.map((shape, i) =>
        Body.at(Body.dynamic({ shape, friction: 0 }), { x: -10, y: 0.5, z: i * 5, vx })))
      rows.slice(1).forEach(({ pose, velocity }, i) => {
        expect(velocity.x, `shape ${i} at ${vx}`).toBeCloseTo(vx, 2)
        expect(pose.y, `shape ${i} at ${vx}`).toBeCloseTo(0.5, 2)
      })
    }
  })))
})

class Slope extends Node.Service<Slope>()("Slope", {
  make: Effect.asVoid(Body3D.make(Body.fixed({ shape: Shape.hull(wedge.map(({ x, y, z }) => ({ x: x * 2, y, z: z * 4 - 2 }))) }), Vec3.zero))
}) {}
class Climber extends Node.Service<Climber>()("Climber", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(Body.kinematic({ shape: Shape.hull(drum.map(p => Vec3.scale(p, 0.4))) }), { x: 0.6, y: 0.3, z: 0 })
    yield* Node.process(body.slide({ x: 1, y: -1, z: 0 }, { maxSlope: 0.6 }))
    return body.pose.get
  })
}) {}
class Ramp extends Node.Service<Ramp>()("Ramp", {
  make: Effect.gen(function*() {
    yield* Slope.add("Slope")
    return yield* Climber.add("Climber")
  })
}) {}
it("walks up a hull with `slide`", () => run(Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Ramp))
  for (let i = 0; i < 120; i++) yield* session.tick()
  const { x, y } = session.read(pose => pose)
  expect(x).toBeGreaterThan(1.5)
  // The slope rises by one in four, and the right side of the drum stands on it.
  expect(Math.abs(y - (x + 0.4) / 4)).toBeLessThan(0.03)
})))

interface Scene { readonly thing: Shape.Shape }
class Ground extends Node.Service<Ground>()("Ground", {
  make: Effect.asVoid(Body3D.make(Body.fixed({ shape: Shape.hull(block(50, 5, 50)) }), { x: 0, y: -2.5, z: 0 }))
}) {}
class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ index, thing }: { readonly index: number } & Scene) {
    const at = { x: index % 4 * 1.2, y: 1 + Math.floor(index / 4) * 1.5, z: 0 }
    const body = yield* Body3D.make(Body.dynamic({ shape: thing }), { ...at, angular: { x: 1, y: 0, z: 1 } })
    if (index === 0) yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => body.push({ y: 1 }))
  })
}) {}
const scene = ({ thing }: Scene) => Node.simulation(Node.Service<{ readonly Scene: true }>()("Scene", {
  make: () => Effect.gen(function*() {
    yield* Ground.add("Ground")
    for (let index = 0; index < 12; index++) yield* Thing.add(`Thing${index}`, { index, thing })
  })
}), { input: [Hands] })
it("is the same body after JSON, which has no -0", () => run(Effect.gen(function*() {
  const mirrored = Shape.hull([...block(1, 1, 1), ...wedge].map(({ x, y, z }) => ({ x: -x, y: -y, z: -z })))
  const turned = { shape: mirrored, position: { x: -0, y: -0, z: -0 }, rotation: { x: -0, y: -0, z: -0, w: 1 } }
  for (const shape of [mirrored, Shape.compound([turned])]) {
    const [live, read] = yield* Effect.forEach([shape, JSON.parse(JSON.stringify(shape)) as typeof shape], thing => Effect.gen(function*() {
      const session = yield* Session.run(scene({ thing }))
      for (let i = 0; i < 5; i++) yield* session.tick()
      return session.checkpoint()
    }))
    expect(live === read).toBe(true)
  }
})))

const rock = Shape.hull(drum.map(p => Vec3.scale(p, 0.5)))
describe("a match that rolled back has the checkpoints of one that never did", () => {
  it("with rocks", () => run(rollsBackAlike(scene({ thing: rock }))))
  it("with hammers", () => run(rollsBackAlike(scene({
    thing: Shape.compound([{ shape: Shape.cylinder(1, 0.1) }, { shape: rock, position: Vec3.scale(Vec3.unitY, 0.4) }])
  }))))
})
