import { Effect, Option } from "effect"
import { expect, it } from "vitest"
import { Node } from "arcadekit"
import { Quat, Scalar, Vec2, Vec3 } from "arcadekit/math"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import * as Space from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"

class Shot extends Node.Service<Shot>()("Shot", {
  make: Effect.fn(function*({ from, velocity }: { readonly from: Vec2.Vec2; readonly velocity: Vec2.Vec2 }) {
    const at = yield* Node.state(from), going = yield* Node.state(velocity)
    yield* Node.process(Effect.gen(function*() {
      const was = yield* at.get, v = yield* going.get, step = Vec2.scale(v, yield* Node.delta)
      const hit = Option.getOrUndefined(yield* Body2D.raycast(was, v, Vec2.length(step)))
      if (hit && Vec2.dot(v, hit.normal) < 0) {
        yield* going.set(Vec2.reflect(v, hit.normal))
        // Just off the wall, so that the next ray does not find it again.
        yield* at.set(Vec2.add(hit.point, Vec2.scale(hit.normal, 0.01)))
      } else yield* at.set(Vec2.add(was, step))
    }))
    return Effect.all({ at: at.get, velocity: going.get })
  })
}) {}
class Wall extends Node.Service<Wall>()("Wall", {
  make: ({ w, h, x, y, angle }: { readonly w: number; readonly h: number; readonly x: number; readonly y: number; readonly angle: number }) =>
    Effect.as(Body2D.make(Body.fixed({ shape: Shape.box(w, h) }), { x, y, angle }), {})
}) {}
class Room extends Node.Service<Room>()("Room", {
  make: Effect.fnUntraced(function*({ from }: { readonly from: Vec2.Vec2 }) {
    for (const side of [-1, 1]) {
      yield* Wall.add(`Side${side}`, { w: 1, h: 12, x: side * 5, y: 0, angle: 0 })
      yield* Wall.add(`End${side}`, { w: 12, h: 1, x: 0, y: side * 5, angle: 0.1 })
    }
    return yield* Shot.add("Shot", { from, velocity: Vec2.make(13, 8) })
  })
}) {}

it("keeps a shot in a room at the same speed, and lets one that starts in a wall out", () => Effect.runPromise(Effect.gen(function*() {
  for (const from of [Vec2.zero, Vec2.make(-5, 0)]) {
    const story = yield* Story.simulate(Node.simulation(Room, { rate: 60 }), { props: { from } })
    let bounces = 0, before = story.read(shot => shot).velocity
    for (let i = 0; i < 5000; i++) {
      story.tick()
      const { at, velocity } = story.read(shot => shot)
      if (velocity.x !== before.x || velocity.y !== before.y) bounces++
      before = velocity
      if (i > 30) expect(Math.max(Math.abs(at.x), Math.abs(at.y))).toBeLessThan(5.1)
    }
    expect(bounces).toBeGreaterThan(100)
    expect(Vec2.length(before)).toBeCloseTo(Vec2.length(Vec2.make(13, 8)), 9)
  }
}).pipe(Effect.scoped, Effect.provide(Rapier2D.layer))))

const floorNormal = (slope: number) => Vec3.make(-Scalar.sin(slope), Scalar.cos(slope), 0)
class Ground extends Node.Service<Ground>()("Ground", {
  make: ({ slope }: { readonly slope: number }) => Effect.as(Space.Body3D.make(Space.Body.fixed({ shape: Space.Shape.box(20, 1, 20) }), {
    ...Vec3.scale(floorNormal(slope), -0.5), rotation: Quat.fromAxisAngle(Vec3.unitZ, slope)
  }), {})
}) {}
class Ramp extends Node.Service<Ramp>()("Ramp", {
  make: Effect.fnUntraced(function*({ slope }: { readonly slope: number }) {
    const normal = floorNormal(slope)
    yield* Ground.add("Ground", { slope })
    const body = yield* Space.Body3D.make(Space.Body.kinematic({ shape: Space.Shape.sphere(0.5) }), Vec3.scale(normal, 0.55))
    const slopes = yield* Node.state<readonly number[]>([])
    yield* Node.process(Effect.gen(function*() {
      const { collisions } = yield* body.slide(Vec3.make(0, -5, 0))
      if (collisions.length) yield* slopes.set(collisions.map(hit => Vec3.angleBetween(hit.normal, Vec3.unitY)))
    }))
    const inside = Effect.map(Space.Body3D.raycast(Vec3.scale(normal, -0.5), Vec3.unitX, 1), Option.map(hit => hit.normal))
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
}).pipe(Effect.scoped, Effect.provide(Rapier3D.layer))))
