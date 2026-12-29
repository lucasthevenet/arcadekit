import { Effect } from "effect"
import { Node, Player, Session } from "arcadekit"
import { Query, World } from "arcadekit/ecs"
import type { Vec3 } from "arcadekit/math"
import { Body, Body3D, Physics3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Hands } from "../../arcadekit/test/fixtures/shared/rollback.ts"

export type Points = readonly Vec3.Vec3[]
export const block = (width: number, height: number, depth: number): Points =>
  [-width / 2, width / 2].flatMap(x => [-height / 2, height / 2].flatMap(y => [-depth / 2, depth / 2].map(z => ({ x, y, z }))))

export const weightless = Physics3D.define({ gravity: { x: 0, y: 0, z: 0 } }), earth = Physics3D.define()
const inspect = Query.make({ read: Body.parts })
export const run = <A>(effect: Effect.Effect<A, unknown, Physics3D.Engine>) => Effect.runPromise(effect.pipe(Effect.provide(Jolt3D.layer)))
/** Tick a game that is one world of these bodies. The rows are its bodies, in the order they are given in. */
export const play = Effect.fnUntraced(function*(physics: Physics3D.Definition, ticks: number, ...bodies: readonly ReturnType<typeof Body.at>[]) {
  const session = yield* Session.run(Node.simulation(Node.Service<{ readonly Arena: true }>()("Arena", {
    make: () => Effect.map(World.add("World", World.define(physics), world => {
      for (const body of bodies) world.spawn(Body.prefab, body)
    }), held => held.view)
  })))
  for (let i = 0; i < ticks; i++) yield* session.tick()
  const world = session.read(view => view)
  return { rows: world.rows(inspect), frame: world.resource(physics.frame) }
})

const slab = Shape.hull(block(50, 5, 50).map(p => ({ ...p, y: p.y - 2.5 })))
interface Scene {
  readonly thing: Shape.Solid
  /** The ground, with its top around a height of 0. A large block when left out. */
  readonly ground?: Body.Definition
}
class Ground extends Node.Service<Ground>()("Ground", {
  make: ({ ground }: { readonly ground: Body.Definition }) =>
    Effect.asVoid(Body3D.make(ground, { x: 0, y: 0, z: 0, ...(ground.kind === "kinematic" && { angular: { x: 0, y: 0.2, z: 0 } }) }))
}) {}
class Thing extends Node.Service<Thing>()("Thing", {
  make: Effect.fnUntraced(function*({ index, thing }: { readonly index: number; readonly thing: Shape.Solid }) {
    const at = { x: index % 4 * 1.2, y: 1 + Math.floor(index / 4) * 1.5, z: 0 }
    const body = yield* Body3D.make(Body.dynamic({ shape: thing }), { ...at, angular: { x: 1, y: 0, z: 1 } })
    if (index === 0) yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => body.push({ y: 1 }))
  })
}) {}
/** Twelve bodies that fall on the ground. A press of `Toss` throws the first one up. */
export const scene = ({ thing, ground = Body.fixed({ shape: slab }) }: Scene) => Node.simulation(Node.Service<{ readonly Scene: true }>()("Scene", {
  make: () => Effect.gen(function*() {
    yield* Ground.add("Ground", { ground })
    for (let index = 0; index < 12; index++) yield* Thing.add(`Thing${index}`, { index, thing })
  })
}), { input: [Hands] })
