// The limits of the solver in the plane, measured through its layer. `node packages/jolt/bench/limits2d.ts piles`
import type { Physics2D } from "arcadekit/physics/2d"
import { Body, Shape } from "arcadekit/physics/2d"
import { hills2D, notched, Scene2D, withSolver2D } from "../test/scene2d.ts"

const [probe = "piles"] = process.argv.slice(2)
const median = (of: number[]) => +[...of].sort((a, b) => a - b)[of.length >> 1]!.toFixed(2)
const cm = (metres: number) => `${(metres * 100).toFixed(1)} cm`
const floor = { shape: Shape.box(60, 1) }

const probes: Record<string, (solver: Physics2D.Solver) => unknown> = {
  /** How far a box sinks under one that weighs more, how high towers stand, and how far a chain stretches under a weight. */
  piles(solver) {
    const stack = (densities: readonly number[]) => {
      const scene = new Scene2D(solver)
      scene.spawn(Body.fixed(floor), { x: 0, y: -0.5 })
      const boxes = densities.map((density, i) => scene.spawn(Body.dynamic({ shape: Shape.box(1, 1), density }), { x: 0, y: i + 0.5 }))
      scene.run(900)
      return boxes
    }
    const chain = (density: number, substeps: number) => {
      const scene = new Scene2D(solver, { substeps })
      let last = scene.spawn(Body.fixed({ shape: Shape.box(0.2, 0.2) }), { x: 0, y: 0 })
      for (let i = 0; i < 20; i++) last = scene.spawn(Body.dynamic({
        shape: Shape.box(0.1, 0.5), density: i === 19 ? density : 1,
        joints: [{ kind: "revolute", parent: last.entity, parentAnchor: { x: 0, y: i ? -0.25 : 0 }, anchor: { x: 0, y: 0.25 } }]
      }), { x: 0, y: -0.25 - i * 0.5 })
      scene.run(600)
      return cm(-last.pose.y - 9.75)
    }
    return {
      "box under one that weighs more": Object.fromEntries([1, 100, 1000].map(times => [times, cm(0.5 - stack([1, times])[0]!.pose.y)])),
      "top of a tower": Object.fromEntries([10, 20, 40].map(count => {
        const { pose } = stack(Array.from({ length: count }, () => 1)).at(-1)!
        return [count, `${cm(count - 0.5 - pose.y)} low, ${cm(Math.abs(pose.x))} aside`]
      })),
      "chain of 20 with a last link that weighs more": Object.fromEntries([1, 20, 200].map(times => [times, { "1 substep": chain(times, 1), "4 substeps": chain(times, 4) }]))
    }
  },
  /** Milliseconds of a tick with its save and of a restore, and the size of the bytes. All bodies stay awake. */
  cost(solver) {
    const crate = Shape.box(0.8, 0.8)
    const scenes = [
      ["500 boxes", crate, floor.shape, 500], ["1000 boxes", crate, floor.shape, 1000], ["500 balls", Shape.circle(0.4), floor.shape, 500],
      ["500 outlines with a notch", notched, floor.shape, 500], ["500 boxes on hills", crate, hills2D, 500]
    ] as const
    return Object.fromEntries(scenes.map(([name, shape, ground, count]) => {
      const scene = new Scene2D(solver), steps: number[] = [], loads: number[] = []
      scene.spawn(Body.fixed({ shape: ground }), { x: 0, y: -0.5 })
      for (let i = 0; i < count; i++) scene.spawn(Body.dynamic({ shape, canSleep: false }), { x: i % 30 * 1.05 - 15, y: 3 + Math.floor(i / 30) * 1.05 })
      scene.run(60)
      for (let i = 0; i < 120; i++) {
        const from = performance.now()
        scene.run(1)
        steps.push(performance.now() - from)
      }
      const { bytes } = scene.snapshot!
      for (let i = 0; i < 9; i++) {
        const fresh = { ...scene.snapshot!, bytes: bytes.slice() }, from = performance.now()
        solver.restore(scene.settings, fresh)
        loads.push(performance.now() - from)
      }
      return [name, { "step and save": median(steps), load: median(loads), bytes: bytes.length }]
    }))
  }
}

console.log(JSON.stringify({ [probe]: await withSolver2D(probes[probe]!) }, undefined, 1))
