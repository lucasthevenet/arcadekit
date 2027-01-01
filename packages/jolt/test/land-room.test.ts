/** Land in a room: a page runs ahead on it, with the same ground as the room. */
import { Effect } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Node, Player } from "arcadekit"
import { Transport } from "arcadekit/transport"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { joinHost, many, openHost } from "../../arcadekit/test/hosting.ts"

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

it.effect("a page runs ahead on the land of its room", () => Effect.gen(function*() {
  const game = Node.simulation(Hills, { input: [Roll] }), host = yield* openHost(many(game, { room: "hills", seats: 1, seed: 7 }))
  const [here, there] = yield* Transport.pair({ capacity: 4096 }), sizes: number[] = []
  yield* host.serve("0", { ...there, send: packet => Effect.andThen(Effect.sync(() => void sizes.push(packet.length)), there.send(packet)) })
  const { session, advance } = yield* joinHost(game, here, { match: "hills" }), shown = new Map<number, any>()
  const look = (view: any) => view.read((root: any) =>
    Effect.flatMap(root.marbles, ([own]: any) => own ? Effect.all({ pose: own.pose, ground: own.ground }) : Effect.succeed(undefined)))
  let compared = 0, east = 0
  for (let tick = 0; tick < 160; tick++) {
    yield* advance({ actions: { [Roll.X.id]: 0.6, [Roll.Z.id]: 0.2 }, groups: [] })
    shown.set(session.state.tick, look(session.state.game))
    for (let i = 0; i < 12; i++) yield* Effect.yieldNow
    // The room is a while behind, so the page is ahead of it in every tick.
    if (tick >= 6) yield* host.advance()
    for (let i = 0; i < 12; i++) yield* Effect.yieldNow
    const sure = session.confirmed, then = shown.get(sure.tick), now = look(sure.game)
    if (!then || !now || sure.tick === session.state.tick) continue
    compared++
    if (now.pose.x > 0) east++
    expect(then, `tick ${sure.tick}`).toEqual(now)
  }
  expect(compared).toBeGreaterThan(130)
  expect(east).toBeGreaterThan(20)
  // The page has the names of the lands, and never their heights.
  expect(Math.max(...sizes.slice(1))).toBeLessThan(2000)
}).pipe(Effect.provide(Jolt3D.layer)) as Effect.Effect<void>)
