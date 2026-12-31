/** Land in a match on the real solver, and on a page that draws it. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer, Random } from "effect"
import * as T from "three"
import { Input, Node, Node3D, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { Draw3D, Three } from "@arcadekit/three"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { many, openHost } from "../../packages/arcadekit/test/hosting.ts"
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

it.live("shows a crater at once, and makes no mesh again when the tick of it runs again", () => Effect.gen(function*() {
  const Look = Input.actions("Range", { X: Input.axis({ steps: 10 }) }), level = Land.make({ width: 160, depth: 160, height: () => 0 })
  let digs = 0
  class Gunner extends Node.Service<Gunner>()("Gunner", {
    make: Effect.gen(function*() {
      const at = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(Input.read(Look), ({ X }) => at.set(X)))
    })
  }) {}
  class Range extends Node.Service<Range>()("Range", {
    make: Effect.gen(function*() {
      const land = yield* Land.add("Land", level)
      yield* Player.each("Gunners", Gunner)
      yield* Node.after("0.5 seconds", Effect.suspend(() => {
        digs++
        return Land.change({ x: 0, z: 0, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
      }))
      return { land: land.now }
    })
  }) {}
  class RangeView extends Node.Service<RangeView>()("RangeView", {
    make: (range: Node.Observed<typeof Range>) => Draw3D.Land.add("Land", { land: range.land, material: new T.MeshStandardMaterial() })
  }) {}
  const online = many(Node.simulation(Range, { input: [Look] }), { room: "range", seats: 2 })
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Match", online.game, { at: Session.room("range") })
      yield* Node.follow(Range, RangeView, { in: match })
      yield* Eye.add("Eye")
    })
  }) {}
  const element = yield* stage, seen = new Set<T.Mesh>(), room: { host?: Effect.Success<typeof hosted>; sent: number } = { sent: 0 }
  let scene: T.Scene | undefined
  const { layer } = Three.configure({ beforeRender: now => { scene = now } }), solver = yield* Layer.build(Jolt3D.layer)
  const hosted = Effect.provide(openHost(online), solver)
  const joining = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 }), host = yield* hosted
      yield* host.meet("0", there)
      room.host = host
      return { ...here, send: packet => {
        room.sent = (JSON.parse(String(packet)) as { readonly tick: number }).tick
        return here.send(packet)
      } }
    })
  }))
  const all = yield* Layer.build(Layer.mergeAll(layer, services, joining, Input.layer(Input.bind(Look, { X: [Input.keys("KeyA", "KeyD")] })))), at = new T.Vector3(0, 9, 0), down = new T.Vector3(0, -1, 0)
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Screen, { size: [100, 100] }), element), all).pipe(Effect.provide(solver))
  /** One more picture. It says how low the middle of the land is in it. */
  const next = Effect.fnUntraced(function*() {
    yield* handle.tick
    // The other player looks elsewhere all the time, so the page never guesses right.
    const { host, sent } = room, tick = host?.session.confirmed.tick ?? 0
    if (host && sent > tick + 2) yield* Effect.provide(host.advance({ "1": { actions: { [Look.X.id]: tick % 10 / 10 }, groups: [] } }), solver)
    yield* Effect.sleep("1 millis")
    present(handle)
    const meshes: T.Mesh[] = []
    scene?.updateMatrixWorld()
    scene?.traverse(one => { if (one instanceof T.Mesh) meshes.push(one) })
    for (const mesh of meshes) seen.add(mesh)
    return new T.Raycaster(at, down).intersectObjects(meshes)[0]?.point.y
  })
  let low: number | undefined
  for (let i = 0; i < 2000 && low !== -2; i++) {
    // The room has not come to the crater yet.
    if (i > 0 && low === undefined) digs = 0
    low = yield* next()
  }
  expect(low).toBe(-2)
  expect(digs).toBeGreaterThan(0)
  expect(room.host!.session.confirmed.tick).toBeLessThan(30)
  for (let i = 0; i < 60; i++) yield* next()
  expect(room.host!.session.confirmed.tick).toBeGreaterThan(31)
  expect(yield* next()).toBe(-2)
  // Once in the room, and several times on the page.
  expect(digs).toBeGreaterThan(3)
  // The land is five by five meshes. The crater is in the middle one, and those around it have its light.
  expect(seen.size).toBe(25 + 9)
}))

it.live("in a game with secrets, draws a crater that the page saw coming before the room tells of it, and makes no mesh twice", () => Effect.gen(function*() {
  const level = Land.make({ width: 160, depth: 160, height: () => 0 }), dig = (x: number, z: number) =>
    Land.change({ x, z, radius: 6 }, (now, { distance }) => now === undefined ? now : now - 2 * (1 - distance / 6))
  class Digger extends Node.Service<Digger>()("Digger", { make: Effect.asVoid(Node3D.place({ x: 0, y: 0, z: 0 })) }) {}
  class Range extends Node.Service<Range>()("Range", {
    make: Effect.gen(function*() {
      const land = yield* Land.add("Land", level, { known: Land.near(60) })
      yield* Player.each("Diggers", Digger)
      yield* Node.after("0.5 seconds", dig(0, 0))
      // No page knows what the room draws, so it can see neither of these coming. The second one is too far away for the player.
      yield* Node.after("1 second", Effect.andThen(Random.next, Effect.andThen(dig(32, 32), dig(-72, -72))))
      return { land: land.now }
    })
  }) {}
  class RangeView extends Node.Service<RangeView>()("RangeView", {
    make: (range: Node.Observed<typeof Range>) => Draw3D.Land.add("Land", { land: range.land, material: new T.MeshStandardMaterial() })
  }) {}
  const Game = Node.simulation(Range, { secrets: true })
  class Screen extends Node.Service<Screen>()("Screen", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Match", Game, { at: Session.room("range") })
      yield* Node.follow(Range, RangeView, { in: match })
      yield* Eye.add("Eye")
    })
  }) {}
  const element = yield* stage, solver = yield* Layer.build(Jolt3D.layer), seen = new Set<T.Mesh>()
  const room = yield* Effect.provide(Room.open(Game, { name: "range" }), solver)
  let scene: T.Scene | undefined
  const { layer } = Three.configure({ beforeRender: now => { scene = now } })
  const joining = Layer.succeed(Session.Transport)(Session.Transport.of({
    connect: () => Effect.gen(function*() {
      const [here, there] = yield* Transport.pair({ capacity: 512 })
      yield* Effect.forkScoped(Effect.ignore(Effect.flatMap(Room.greet(there), caller => room.admit(caller))))
      return here
    })
  }))
  const all = yield* Layer.build(Layer.mergeAll(layer, services, joining)), down = new T.Vector3(0, -1, 0)
  const handle = yield* Effect.provide(Browser.attach(Browser.surface(Screen, { size: [100, 100] }), element), all).pipe(Effect.provide(solver))
  const spots = [[0, 0], [32, 32], [-72, -72]] as const, [near, unseen] = [[0, 0], [32, 32]].map(([x, z]) =>
    Effect.map(room.read(range => range.land), land => (Land.placeAt(land, x!, z!) as Land.Ground).height)) as [Effect.Effect<number>, Effect.Effect<number>]
  let ahead = 0, drawn: readonly (number | undefined)[] = []
  for (let i = 0; i < 400 && drawn[1] !== -2; i++) {
    yield* handle.tick
    yield* Effect.provide(room.advance, solver)
    yield* Effect.sleep("1 millis")
    present(handle)
    const meshes: T.Mesh[] = []
    scene?.updateMatrixWorld()
    scene?.traverse(one => { if (one instanceof T.Mesh) meshes.push(one) })
    for (const mesh of meshes) seen.add(mesh)
    drawn = spots.map(([x, z]) => new T.Raycaster(new T.Vector3(x, 9, z), down).intersectObjects(meshes)[0]?.point.y)
    if (drawn[0] === -2 && (yield* near) === 0) ahead++
    // It is never drawn as a hole, and never before the room dug it.
    if (meshes.length > 0) expect(drawn).not.toContain(undefined)
    if ((yield* unseen) === 0) expect(drawn[1] ?? 0).toBe(0)
  }
  expect(drawn).toEqual([-2, -2, 0])
  expect(ahead).toBeGreaterThan(0)
  // The land is five by five meshes, and a crater is in one of them that has eight around it.
  expect(seen.size).toBe(25 + 9 + 9)
}))
