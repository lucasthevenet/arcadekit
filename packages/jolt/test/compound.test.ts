import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Player, Session } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Hands, rollsBackAlike } from "../../arcadekit/test/fixtures/shared/rollback.ts"
import { rowsOf, Scene, settings, withSolver } from "./scene.ts"


/** A pile of dumbbells, whose parts touch each other all the time. The button throws one of them up. */
const dumbbell = Body.dynamic({
  shape: Shape.compound([
    { shape: Shape.cylinder(2, 0.12) },
    { shape: Shape.sphere(0.4), position: { x: 0, y: 1, z: 0 } },
    { shape: Shape.sphere(0.4), position: { x: 0, y: -1, z: 0 } }
  ])
})
const slab = Body.fixed({ shape: Shape.box(50, 1, 50) })

class Dumbbell extends Node.Service<Dumbbell>()("Dumbbell", {
  make: Effect.fnUntraced(function*({ index }: { readonly index: number }) {
    const at = { x: index % 4 * 1.2, y: 1 + Math.floor(index / 4) * 1.5, z: 0 }
    const body = yield* Body3D.make(dumbbell, { ...at, angular: { x: 1, y: 0, z: 1 } })
    if (index === 0) yield* Node.connect(Player.anyone.pressed(Hands.Toss), () => body.push({ y: 1 }))
  })
}) {}
class Pile extends Node.Service<Pile>()("Pile", {
  make: Effect.gen(function*() {
    yield* Body3D.make(slab, { x: 0, y: -0.5, z: 0 })
    for (let index = 0; index < 12; index++) yield* Dumbbell.add(`Dumbbell${index}`, { index })
  })
}) {}
const Game = Node.simulation(Pile, { input: [Hands] })

it.effect("a match of compounds that rolls back has the checkpoints of one that never did", () =>
  rollsBackAlike(Game).pipe(Effect.provide(Jolt3D.layer)))

it.effect("a world of compounds restored from a checkpoint keeps simulating the same bytes", () =>
  Effect.gen(function*() {
    const first = yield* Session.run(Game)
    for (let tick = 1; tick <= 60; tick++) yield* first.tick()
    const second = yield* Session.run(Game, { resume: first.checkpoint() })
    for (let tick = 61; tick <= 90; tick++) {
      yield* first.tick()
      yield* second.tick()
      assert.equal(second.checkpoint(), first.checkpoint(), `tick ${tick}`)
    }
  }).pipe(Effect.provide(Jolt3D.layer)))

it("draws the lines of every part", () => withSolver(solver => {
  const count = (shape: Shape.Shape) => {
    const scene = new Scene()
    scene.spawn(Body.fixed({ shape }), { x: 0, y: 0, z: 0 })
    return solver.restore(settings(), solver.step(settings(), undefined, rowsOf(scene.rows), 1 / 60)).lines().length
  }
  const box = Shape.box(1, 1, 1), sphere = Shape.sphere(0.5)
  assert.ok(count(box) > 0)
  assert.equal(count(Shape.compound([{ shape: box }, { shape: sphere, position: { x: 1, y: 0, z: 0 } }])), count(box) + count(sphere))
}))
