import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Jolt3D } from "@arcadekit/jolt/3d"

const floorNormal = (slope: number) => Vec3.make(-Scalar.sin(slope), Scalar.cos(slope), 0)
class Ground extends Node.Service<Ground>()("Ground", {
  make: ({ slope }: { readonly slope: number }) => Effect.as(Body3D.make(Body.fixed({ shape: Shape.box(20, 1, 20) }), {
    ...Vec3.scale(floorNormal(slope), -0.5), rotation: Quat.fromAxisAngle(Vec3.unitZ, slope)
  }), {})
}) {}
class Ramp extends Node.Service<Ramp>()("Ramp", {
  make: Effect.fnUntraced(function*({ slope }: { readonly slope: number }) {
    const normal = floorNormal(slope)
    yield* Ground.add("Ground", { slope })
    const body = yield* Body3D.make(Body.kinematic({ shape: Shape.sphere(0.5) }), Vec3.scale(normal, 0.55))
    const slopes = yield* Node.state<readonly number[]>([])
    yield* Node.process(Effect.gen(function*() {
      const { collisions } = yield* body.slide(Vec3.make(0, -5, 0))
      if (collisions.length) yield* slopes.set(collisions.map(hit => Vec3.angleBetween(hit.normal, Vec3.unitY)))
    }))
    const inside = Effect.map(Body3D.raycast(Vec3.scale(normal, -0.5), Vec3.unitX, 1), Option.map(hit => hit.normal))
    return Effect.all({ slopes: slopes.get, inside })
  })
}) {}

it("finds the slope of the ground that a character stands on, and none inside a box", () => Effect.runPromise(Effect.gen(function*() {
  for (const slope of [0, 30, 60, 80]) {
    const story = yield* Story.simulate(Node.simulation(Ramp, {}), { props: { slope: Scalar.radians(slope) } })
    story.tick(3)
    const { slopes, inside } = story.read(ramp => ramp)
    expect(slopes.length).toBeGreaterThan(0)
    for (const found of slopes) expect(Math.abs(Scalar.degrees(found) - slope)).toBeLessThan(0.1)
    expect(Vec3.angleBetween(Option.getOrThrow(inside), Vec3.unitY)).toBe(Math.PI / 2)
  }
}).pipe(Effect.scoped, Effect.provide(Jolt3D.layer))))
