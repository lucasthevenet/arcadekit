import { expect, it } from "vitest"
import { Vec3 } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/3d"
import { rowsOf, Scene, settings, withSolver } from "./scene.ts"

// Alone in its file: the memory of the solver only grows once, and this has to be the first thing that needs more.
it("a match of many bodies loads into a program that has just started", () => withSolver(solver => {
  const scene = new Scene(), still = settings({ gravity: Vec3.zero }), box = Body.dynamic({ shape: Shape.box(0.8, 0.8, 0.8) })
  for (let i = 0; i < 1000; i++) scene.spawn(box, { x: (i % 10) * 0.8, y: Math.floor(i / 100) * 0.8, z: (Math.floor(i / 10) % 10) * 0.8 })
  const saved = solver.step(still, undefined, rowsOf(scene.rows), 1 / 60)
  const joined = { ...saved, bytes: saved.bytes.slice() }
  expect(solver.restore(still, joined).point(Vec3.zero)).toEqual([scene.rows[0]!.entity])
}))
