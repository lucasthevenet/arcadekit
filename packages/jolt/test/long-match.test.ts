import { expect, it } from "vitest"
import { Vec3 } from "arcadekit/math"
import { Body, type Physics3D, Shape } from "arcadekit/physics/3d"
import { rowsOf, Scene, settings, withSolver } from "./scene.ts"

const still = settings({ gravity: Vec3.zero }), ball = Body.dynamic({ shape: Shape.sphere(0.5) }), dt = 1 / 60

/** The rows of a match in which so many things came and went before. */
const after = (gone: number, bodies: number) => {
  const scene = new Scene()
  for (let i = 0; i < bodies; i++) scene.spawn(ball, { x: i * 0.9, y: 0, z: 0 })
  return scene.rows.map(row => ({ ...row, entity: { index: row.entity.index + gone, generation: 1 } as typeof row.entity }))
}

it.each([1_000, 1_000_000, 2 ** 40])("bodies still meet after %i others have come and gone", gone => withSolver(solver => {
  const rows = after(gone, 12), met: number[][] = []
  let live: Physics3D.Snapshot | undefined
  for (let i = 0; i < 20; i++) {
    live = solver.step(still, live, rowsOf(rows), dt)
    for (const { phase, a, b } of live.contacts) if (phase === "begin") met.push([a.index - gone, b.index - gone])
  }
  // Each one is a little too close to the next.
  expect(met.sort(([a], [b]) => a! - b!)).toEqual(Array.from({ length: 11 }, (_, i) => [i, i + 1]))
  const frame = solver.restore(still, { ...live!, bytes: live!.bytes.slice() })
  for (const { entity, pose } of rows) expect(frame.overlap(Shape.sphere(0.1), pose)).toEqual([entity])
}))

it("a body never gets the place of another one that is there, or was there in the last tick", () => withSolver(solver => {
  // These would all have the same place.
  const rows = after(0, 40).map((row, i) => ({ ...row, entity: { index: i * 65_536, generation: 1 } as typeof row.entity }))
  let live = solver.step(still, undefined, rowsOf(rows.slice(0, 20)), dt)
  for (let i = 1; i < 20; i++) {
    const now = rows.slice(i, i + 20), before = new Set(live.links.map(l => l.body))
    const kept = new Set(live.links.filter(l => now.some(r => r.entity.index === l.entity.index)).map(l => l.body))
    live = solver.step(still, live, rowsOf(now), dt)
    expect(new Set(live.links.map(l => l.body % 0x80_0000)).size).toBe(20)
    for (const { body } of live.links) expect(kept.has(body) || !before.has(body)).toBe(true)
  }
}))

it("goes on from a save when the last of many bodies leaves", () => withSolver(solver => {
  const rows = after(0, 100)
  const saved = solver.step(still, undefined, rowsOf(rows), dt)
  const live = solver.step(still, { ...saved, bytes: saved.bytes.slice() }, rowsOf(structuredClone(rows.slice(0, 10))), dt)
  expect(live.links).toHaveLength(10)
}))
