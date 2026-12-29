import { Option } from "effect"
import { Noise } from "arcadekit/math"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import { hills, joint, random, rowsOf, Scene, settings, solid, withSolver } from "./scene.ts"

/** FNV-1a, over bytes and over the bits of numbers. */
function hasher() {
  let h = 2166136261
  const bytes = (of: Uint8Array) => { for (const b of of) h = Math.imul(h ^ b, 16777619) }
  return { bytes, json: (of: unknown) => bytes(new TextEncoder().encode(JSON.stringify(of))), end: () => (h >>> 0).toString(16).padStart(8, "0") }
}

/** Random matches with every shape and joint: for each, a hash of the bytes of all ticks, and one of what the queries answer. */
export const matches = () => withSolver(solver => Array.from({ length: 20 }, (_, i) => {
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

/** Matches on a heightfield with a hole that is dug twice, fixed or turning. The hashes are also of its text and of `groundAt`. */
export const heightfields = () => withSolver(solver => Array.from({ length: 10 }, (_, i) => {
  const r = random(i + 1), scene = new Scene(), world = settings({ substeps: i % 3 + 1 }), bytes = hasher(), answers = hasher(), make = i % 2 ? Body.fixed : Body.kinematic
  let ground = Shape.heightfield({
    cell: 0.7, columns: 30, rows: 22, height: (x, z, column, row) => column === 9 && row === 12 ? null : 1.5 * Noise.simplex(i, { size: 8, octaves: 4 }, x, z)
  })
  const land = scene.spawn(make({ shape: ground }), { x: 0, y: 0, z: 0, angular: { x: 0, y: i % 2 ? 0 : 0.2, z: 0 } })
  for (let n = 0; n < 40; n++) scene.spawn(Body.dynamic({ shape: solid(r), friction: r.between(0, 1), density: r.between(0.2, 5) }), { ...r.vector(5), y: r.between(2, 6), rotation: r.turn() })
  let live: Physics3D.Snapshot | undefined
  for (let tick = 0; tick < 180; tick++) {
    if (tick === 60 || tick === 120) {
      const at = r.vector(4)
      ground = Shape.sculpt(ground, (h, x, z) => h === null ? null : h - Math.max(0, 1.5 - Math.sqrt((x - at.x) ** 2 + (z - at.z) ** 2)))
      land.body = make({ shape: ground })
      answers.json(ground)
    }
    live = solver.step(world, live, rowsOf(scene.rows), 1 / 60)
    bytes.bytes(live.bytes)
    if (tick % 10) continue
    const frame = solver.restore(world, live)
    for (let n = 0; n < 10; n++) {
      const from = { ...r.vector(6), y: 5 }
      answers.json([frame.raycast(from, { x: 0.2, y: -1, z: 0.1 }, 20), frame.castShape(solid(r), from, { x: 0, y: -1, z: 0 }, 20), Option.getOrNull(Shape.groundAt(ground, from))])
    }
  }
  return `${bytes.end()} ${answers.end()}`
}))
