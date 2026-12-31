/** Land in a match on the real solver, and on a page that draws it. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as T from "three"
import { Node, Node3D, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Draw3D, Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"

const hills = Land.make({ width: 96, depth: 96, height: (x, z) => 5 * Noise.simplex(7, { size: 40, octaves: 3 }, x, z) })

class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.fnUntraced(function*({ x, z }: { readonly x: number; readonly z: number }) {
    const { height } = Land.placeAt(hills, x, z) as Land.Ground
    const body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5), angularDamping: 3 }), { x, y: height + 3, z })
    return { pose: body.pose.get }
  })
}) {}
class Valley extends Node.Service<Valley>()("Valley", {
  make: Effect.fnUntraced(function*() {
    const land = yield* Land.add("Hills", hills, { friction: 1 })
    for (let i = 0; i < 9; i++) yield* Ball.add(`Ball${i}`, { x: i % 3 * 20 - 20, z: Math.floor(i / 3) * 20 - 20 })
    return { land: land.now }
  })
}) {}
const Game = Node.simulation(Valley)

class ValleyView extends Node.Service<ValleyView>()("ValleyView", {
  make: (valley: Node.Observed<typeof Valley>) => Draw3D.Land.add("Hills", { land: valley.land, material: new T.MeshStandardMaterial() })
}) {}
class BallView extends Node.Service<BallView>()("BallView", {
  make: (_: Node.Observed<typeof Ball>) => Draw3D.Sphere.add("Ball", { lit: true })
}) {}
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 30, z: 50 })
    yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] })
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Game)
    yield* Node.follow(Valley, ValleyView, { in: match })
    yield* Node.follow(Ball, BallView, { in: match })
    yield* Eye.add("Eye")
  })
}) {}

it.live("bodies lie on the triangles that are drawn", () => Effect.gen(function*() {
  const element = yield* stage, scenes: T.Scene[] = []
  const { layer } = Three.configure({ beforeRender: scene => { scenes[0] = scene } })
  const all = yield* Layer.build(Layer.mergeAll(layer, services, Jolt3D.layer))
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Page, { size: [100, 100] }), element), all)
  yield* presentUntil(handle, () => scenes.length > 0)
  for (let tick = 0; tick < 240; tick++) yield* handle.tick
  present(handle)
  const land: T.Mesh[] = [], balls: T.Mesh[] = []
  scenes[0]!.updateMatrixWorld()
  scenes[0]!.traverse(one => {
    if (one instanceof T.Mesh) (one.geometry instanceof T.SphereGeometry ? balls : land).push(one)
  })
  expect([balls.length, land.length]).toEqual([9, 9])
  const ray = new T.Raycaster(), at = new T.Vector3()
  for (const ball of balls) {
    ball.getWorldPosition(at)
    // The nearest ground is along its normal, so that is where to look.
    const { normal } = Land.placeAt(hills, at.x, at.z) as Land.Ground
    ray.set(at, new T.Vector3(-normal.x, -normal.y, -normal.z))
    expect(Math.abs(ray.intersectObjects(land)[0]!.distance - 0.5)).toBeLessThan(0.06)
  }
}))
