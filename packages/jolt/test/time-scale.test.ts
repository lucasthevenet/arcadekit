/** Bodies in a branch with a time of its own, on the real solver. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node3D } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Spatial3D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

class Cube extends Node.Service<Cube>()("Cube", {
  make: Effect.gen(function*() {
    const body = yield* Body3D.make(Body.dynamic({ shape: Shape.box(1, 1, 1), angularDamping: 1 }), { x: 0, y: 0, z: 0, vx: 2, vy: 5, angular: { x: 0, y: 1, z: 0 } })
    return { at: body.pose.get, speed: body.velocity.get }
  })
}) {}

it("falls and turns the same way in a slow branch, over more ticks", () => Effect.runPromise(Effect.gen(function*() {
  class Sky extends Node.Service<Sky>()("Sky", {
    make: ({ scale }: { readonly scale: number }) =>
      Node.box("World", Node.timeScale(Effect.map(Node.tick, tick => tick === 1 ? 1 : scale)), Cube.add("Cube"))
  }) {}
  const fall = (scale: number, ticks: number) => Effect.map(Story.simulate(Node.simulation(Sky), { props: { scale } }), story => {
    story.tick(1 + ticks)
    return story.read(cube => Effect.all(cube))
  })
  const one = yield* fall(1, 60), other = yield* fall(0.25, 240)
  // A quarter of a step makes the sum of a fall more precise, so they differ by that: g·t·dt/2 is 0.08 m here.
  expect(other.at.x).toBeCloseTo(one.at.x, 1)
  expect(Math.abs(other.at.y - one.at.y)).toBeLessThan(0.08)
  expect(other.speed.y).toBeCloseTo(one.speed.y, 3)
  expect(other.at.rotation.y).toBeCloseTo(one.at.rotation.y, 2)
}).pipe(Effect.provide(Jolt3D.layer))))

it("moves a body in every tick, also when its node has a turn in each fourth only, and from any tick", () => Effect.runPromise(Effect.gen(function*() {
  class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node3D.place({ x: 0, y: 0, z: 0 }), Spatial3D.member()) }) {}
  class Puck extends Node.Service<Puck>()("Puck", {
    make: Effect.gen(function*() {
      const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.2) }), { x: 0, y: 0, z: 0, vz: 6 })
      yield* Spatial3D.awakeNear(Post, [{ within: 3, every: 4 }])
      return { at: body.pose.get }
    })
  }) {}
  class Rink extends Node.Service<Rink>()("Rink", {
    make: Effect.gen(function*() {
      yield* Body3D.setup({ gravity: { x: 0, y: 0, z: 0 } })
      yield* Post.add("Post")
      return yield* Puck.add("Puck")
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Rink)), z = () => story.read(puck => puck.at).z, saved: string[] = []
  for (let tick = 0; tick < 60; tick++) {
    const before = z()
    saved.push(story.checkpoint())
    story.tick(1)
    // Further away than 3 it stands still, once it has had its turn there.
    if (tick > 0 && tick < 28) expect(z() - before).toBeCloseTo(0.1, 4)
  }
  expect(z()).toBeGreaterThan(3)
  expect(z()).toBeLessThan(3.8)
  const end = story.checkpoint()
  for (const [tick, from] of saved.entries()) {
    story.restore(from)
    story.tick(60 - tick)
    expect(story.checkpoint(), `from ${tick}`).toBe(end)
  }
}).pipe(Effect.provide(Jolt3D.layer))))
