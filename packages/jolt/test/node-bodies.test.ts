/** Bodies as nodes, on the real solver. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

const only = <A, R>(name: string, make: () => Effect.Effect<A, never, R>) =>
  Node.implement(Node.Contract<{ readonly [name]: true }, A>()(name), { make })

it("runs bodies in space, and goes on from a checkpoint the same way", () => Effect.runPromise(Effect.gen(function*() {
  const Floor = only("Floor", () => Effect.asVoid(
    Body3D.make(Body.fixed({ shape: Shape.box(20, 1, 20) }), { x: 0, y: -0.5, z: 0 })))
  const Ball = only("Ball", Effect.fnUntraced(function*() {
    const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5) }), { x: 0, y: 3, z: 0, vx: 1 })
    const bumps = yield* Node.state(0)
    yield* Node.connect(body.entered, () => bumps.update(n => n + 1))
    return Effect.all({ pose: body.pose.get, bumps: bumps.get })
  }))
  const Game = Node.simulation(only("Yard", Effect.fnUntraced(function*() {
    yield* Floor.add("Floor")
    return yield* Ball.add("Ball")
  })))
  const story = yield* Story.simulate(Game), other = yield* Story.simulate(Game)
  story.tick(50)
  other.restore(story.checkpoint())
  story.tick(70)
  other.tick(70)
  const { pose, bumps } = story.read(ball => ball)
  expect(pose.y).toBeCloseTo(0.5, 1)
  expect(pose.x).toBeGreaterThan(0.5)
  expect(Math.abs(pose.rotation.z)).toBeGreaterThan(0.1)
  expect(bumps).toBeGreaterThan(0)
  expect(other.checkpoint()).toBe(story.checkpoint())
}).pipe(Effect.provide(Jolt3D.layer))))
