/** Land in a room: a page runs ahead on it, with the same ground as the room. */
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Node, Player } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hosted } from "../../arcadekit/test/hosted.ts"

const Roll = Input.actions("Roll", { X: Input.axis({ steps: 10 }), Z: Input.axis({ steps: 10 }) })
const height = (x: number, z: number) => 3 * Noise.simplex(7, { size: 30, octaves: 2 }, x, z)
const west = Land.make({ width: 64, depth: 64, at: { x: -32, z: 0 }, height }), east = Land.make({ width: 64, depth: 64, at: { x: 32, z: 0 }, height })

class Marble extends Node.Service<Marble>()("Marble", {
  make: Effect.fnUntraced(function*() {
    const x = -3, body = yield* Body3D.make(Body.dynamic({ shape: Shape.sphere(0.5), friction: 1 }), { x, y: height(x, 0) + 1, z: 0 })
    const ground = yield* Node.state("Outside")
    yield* Node.process(Effect.gen(function*() {
      const { X, Z } = yield* Input.read(Roll), { x, z } = yield* body.pose.get
      yield* body.push({ x: X / 20, y: 0, z: Z / 20 })
      yield* ground.set((yield* Land.at(x, z))._tag)
    }))
    return { pose: body.pose.get, ground: ground.get }
  })
}) {}
class East extends Node.Service<East>()("East", { make: () => Effect.asVoid(Land.add("Land", east)) }) {}
class Hills extends Node.Service<Hills>()("Hills", {
  make: Effect.gen(function*() {
    yield* Land.add("West", west)
    const marbles = yield* Player.each("Marbles", Marble), sections = yield* Node.group("Sections", East), time = yield* Node.state(0)
    yield* sections.spawn()
    yield* Node.process(Effect.gen(function*() {
      const now = (yield* time.get) + 1
      yield* time.set(now)
      // The other half is gone for a while.
      if (now === 60) yield* sections.free()
      if (now === 75) yield* sections.spawn()
    }))
    return { marbles: marbles.all }
  })
}) {}

for (const authority of [undefined, "server"] as const) it.effect(`a page runs ahead on the land of its room${authority ? " with server authority" : ""}`, () => Effect.gen(function*() {
  const services = yield* Effect.context<never>(), game = Node.simulation(Hills, { input: [Roll], ...(authority && { authority }) })
  const match = hosted(game, services, ["0"], {}, () => ({ [Roll.X.id]: 0.6, [Roll.Z.id]: 0.2 }), authority ? undefined : 7 as never)
  const page = match.page(["0"]), way: Uint8Array[] = [], shown = new Map<number, any>()
  const look = (view: any) => view.read((root: any) =>
    Effect.flatMap(root.marbles, ([own]: any) => Effect.all({ pose: own.pose, ground: own.ground })))
  let compared = 0, east = 0
  for (let tick = 0; tick < 160; tick++) {
    match.tick()
    page.telling.hear(match.news, page.ids, match.state)
    way.push(page.telling.packet(match.state)!)
    if (way.length <= 3) continue
    page.showing.read(way.shift()!)
    page.ahead(6)
    const { view, sure } = page.showing.eye(page.ids)! as any
    shown.set(view.image.tick, look(view))
    const then = shown.get(sure.image.tick), now = look(sure)
    if (!then) continue
    compared++
    if (now.pose.x > 0) east++
    expect(then.ground).toBe(now.ground)
    for (const axis of ["x", "y", "z"]) expect(then.pose[axis], `${axis} at tick ${sure.image.tick}`).toBeCloseTo(now.pose[axis], 4)
  }
  expect(compared).toBeGreaterThan(130)
  expect(east).toBeGreaterThan(20)
  // The page has the names of the lands, and never their heights.
  expect(Math.max(...way.map(packet => packet.length))).toBeLessThan(2000)
}).pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<void>)
