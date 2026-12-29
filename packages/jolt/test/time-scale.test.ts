/** Bodies in a branch with a time of its own, on the real solver. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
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
