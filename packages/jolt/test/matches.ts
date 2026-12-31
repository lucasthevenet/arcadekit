import { Effect, Option } from "effect"
import { Node, Session } from "arcadekit"
import { Land } from "arcadekit/land"
import { Noise } from "arcadekit/math"
import { Body, Body3D, type Physics3D, Shape } from "arcadekit/physics/3d"
import { Body as Body2, Shape as Shape2 } from "arcadekit/physics/2d"
import { Jolt3D } from "@arcadekit/jolt/3d"
import { hills, joint, random, rowsOf, Scene, settings, solid, withSolver } from "./scene.ts"
import { hills2D, joint2D, Scene2D, shape2D, withSolver2D } from "./scene2d.ts"

/** FNV-1a, over bytes and over the bits of numbers. */
function hasher() {
  let h = 2166136261
  const bytes = (of: Uint8Array) => { for (const b of of) h = Math.imul(h ^ b, 16777619) }
  return { bytes, json: (of: unknown) => bytes(new TextEncoder().encode(JSON.stringify(of))), end: () => (h >>> 0).toString(16).padStart(8, "0") }
}

/** Random matches with every shape and joint: for each, a hash of the bytes of all ticks, and one of what the queries answer. */
const inSpace = () => withSolver(solver => Array.from({ length: 20 }, (_, i) => {
  const r = random(i + 1), scene = new Scene(), world = settings({ substeps: i % 3 + 1 }), bytes = hasher(), answers = hasher()
  scene.spawn(Body.fixed({ shape: hills(16, 1.5, 0.8) }), { x: 0, y: 0, z: 0 })
  const walker = scene.spawn(Body.kinematic({ shape: solid(r) }), { x: 0, y: 1.5, z: 0 })
  for (let n = 0; n < 40; n++) {
    const near = r.one(scene.rows), linked = n > 5 && r.next() < 0.3
    scene.spawn(Body.dynamic({
      shape: solid(r), friction: r.between(0, 1), restitution: r.between(0, 0.6), density: r.between(0.2, 5), ...linked && { joints: [joint(r, near.entity)] }
    }), { ...r.vector(5), y: r.between(2, 6), rotation: r.turn(), angular: r.vector(3) })
  }
  let live: Physics3D.Snapshot | undefined
  for (let tick = 0; tick < 180; tick++) {
    live = solver.step(world, live, rowsOf(scene.rows), 1 / 60)
    bytes.bytes(live.bytes)
    if (tick % 10) continue
    const frame = solver.restore(world, live)
    for (let n = 0; n < 10; n++) {
      const from = { ...r.vector(6), y: 5 }, way = { ...r.vector(0.5), y: -1 }, shape = solid(r), low = { ...from, y: 0.5 }
      answers.json([frame.raycast(from, way, 20), frame.castShape(shape, from, way, 20), frame.overlap(shape, low), frame.point(low)])
    }
    answers.json(live.contacts.map(({ a, b }) => frame.manifolds(a, b)))
    const move = Option.getOrThrow(frame.moveCharacter(walker.entity, { x: 0.1, y: -0.1, z: 0 }, { snap: 0.1, step: { height: 0.3, width: 0.1 } }))
    answers.json(move)
  }
  return `${bytes.end()} ${answers.end()}`
}))

/** The same in the plane. */
const inPlane = () => withSolver2D(solver => Array.from({ length: 20 }, (_, i) => {
  const r = random(i + 1), scene = new Scene2D(solver, { substeps: i % 3 + 1 }), bytes = hasher(), answers = hasher()
  if (i % 2) scene.spawn(Body2.fixed({ shape: hills2D }), { x: 0, y: 0 })
  else for (let x = -12; x <= 12; x++) scene.spawn(x % 4 ? Body2.fixed({ shape: Shape2.box(1, 1) }) : Body2.kinematic({ shape: Shape2.box(1, 1) }), { x, y: 0 })
  const walker = scene.spawn(Body2.kinematic({ shape: shape2D(r) }), { x: 0, y: 1.5 })
  for (let n = 0; n < 40; n++) {
    const near = r.one(scene.rows), linked = n > 5 && r.next() < 0.3
    scene.spawn(Body2.dynamic({
      shape: shape2D(r), friction: r.between(0, 1), restitution: r.between(0, 0.6), density: r.between(0.2, 5), ...linked && { joints: [joint2D(r, near.entity)] }
    }), { x: r.between(-10, 10), y: r.between(2, 8), angle: r.between(-3, 3), angular: r.between(-3, 3) })
  }
  scene.run(180, tick => {
    const { contacts, bytes: all } = scene.snapshot!
    bytes.bytes(all)
    if (tick % 10) return
    const frame = scene.frame()
    for (let n = 0; n < 10; n++) {
      const from = { x: r.between(-10, 10), y: 6 }, way = { x: r.between(-0.5, 0.5), y: -1 }, shape = shape2D(r), low = { x: from.x, y: 0.5, angle: r.between(-3, 3) }
      answers.json([frame.raycast(from, way, 20), frame.castShape(shape, from, way, 20), frame.overlap(shape, low), frame.point(low)])
    }
    answers.json(contacts.map(({ a, b }) => frame.manifolds(a, b)))
    answers.json(Option.getOrThrow(frame.moveCharacter(walker.entity, { x: 0.1, y: -0.1 }, { snap: 0.1, step: { height: 0.3, width: 0.1 } })))
  })
  return `${bytes.end()} ${answers.end()}`
}))

/** Games on two lands: for each, a hash of what it saves on the way, and one of what rays answer. */
const onLand = () => Effect.runPromise(Effect.forEach([1, 2, 3, 4], Effect.fnUntraced(function*(seed) {
  const r = random(seed), bytes = hasher(), answers = hasher()
  const height = (x: number, z: number) => x * x + z * z < 4 ? undefined : 4 * Noise.simplex(seed, { size: 25, octaves: 3 }, x, z)
  class Thing extends Node.Service<Thing>()("Thing", {
    make: ({ body, at }: { readonly body: Body.Definition; readonly at: Body.Initial }) => Body3D.make(body, at)
  }) {}
  class Hills extends Node.Service<Hills>()("Hills", {
    make: Effect.gen(function*() {
      for (const x of [-20, 20]) yield* Land.add(`Land${x}`, Land.make({ width: 40, depth: 60, at: { x, z: 0 }, height }), { friction: 0.7 })
      for (let i = 0; i < 30; i++) {
        const body = Body.dynamic({ shape: i % 2 ? Shape.sphere(0.5) : Shape.box(1, 1, 1), friction: r.between(0, 1) })
        yield* Thing.add(`Thing${i}`, { body, at: { ...r.vector(25), y: r.between(5, 9), rotation: r.turn() } })
      }
    })
  }) {}
  const session = yield* Session.run(Node.simulation(Hills), { seed })
  for (let tick = 1; tick <= 180; tick++) {
    yield* session.tick()
    if (tick % 10) continue
    bytes.json(session.checkpoint())
    const from = { ...r.vector(30), y: 9 }, way = { ...r.vector(0.5), y: -1 }
    answers.json(session.confirmed.game.read(() => Body3D.raycast(from, way, 40)))
  }
  return `${bytes.end()} ${answers.end()}`
})).pipe(Effect.provide(Jolt3D.layer)))

export const matches = async () => ({ "3d": await inSpace(), "2d": await inPlane(), land: await onLand() })
