import { Effect } from "effect"
import { Vec2 } from "arcadekit/math"
import { Body, type Joint, Physics2D, Shape } from "arcadekit/physics/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { floats, type Random, Stage } from "./scene.ts"

type Row = { -readonly [K in "entity" | "body" | "pose" | "velocity" | "impulse"]: Physics2D.Row[K] } & { pace?: number }

/** A match in the plane, without a world. */
export class Scene2D extends Stage<Row> {
  readonly solver: Physics2D.Solver
  readonly settings: Physics2D.Settings
  snapshot: Physics2D.Snapshot | undefined
  constructor(solver: Physics2D.Solver, options?: Physics2D.Options) {
    super()
    this.solver = solver
    const { gravity, substeps } = Physics2D.define(options)
    this.settings = { gravity, substeps }
  }
  spawn(body: Body.Definition, initial: Body.Initial) {
    const { pose, velocity, impulse } = Body.at(body, initial)
    return this.add(entity => ({ entity, body, pose: floats(pose), velocity: floats(velocity), impulse: floats(impulse) }))
  }
  step(rows: readonly Row[], from: Physics2D.Snapshot | undefined): Physics2D.Snapshot {
    const all = { forEach: (use: (row: Row) => undefined) => { for (const row of rows) use(row) } } as unknown as Physics2D.Rows
    return this.solver.step(this.settings, from, all, 1 / 60)
  }
  run(ticks: number, each?: (tick: number) => void) {
    for (let tick = 0; tick < ticks; tick++) {
      this.snapshot = this.step(this.rows, this.snapshot)
      each?.(tick)
    }
  }
  frame() {
    return this.solver.restore(this.settings, this.snapshot!)
  }
}
export const withSolver2D = <A>(use: (solver: Physics2D.Solver) => A) =>
  Effect.runPromise(Effect.map(Physics2D.Engine, use).pipe(Effect.provide(Jolt2D.layer)))

const sin = (angle: number) => Vec2.fromAngle(angle).y
/** `Math.sin` would differ between browsers. */
const wave = (x: number) => 0.8 * sin(x * 0.7) + 0.4 * sin(x * 1.3 + 1.6)
/** One outline of hills from x = -22 to 22, and its height at a point. */
export const cell = 44 / 59
export const hills2D = Shape.polygon([{ x: -22, y: -6 }, { x: 22, y: -6 }, ...Array.from({ length: 60 }, (_, i) => ({ x: 22 - i * cell, y: wave(22 - i * cell) }))])
export function hillAt(x: number) {
  const from = -22 + Math.floor((x + 22) / cell) * cell, low = wave(from)
  return low + (wave(from + cell) - low) * (x - from) / cell
}
export const corners = [{ x: -0.4, y: -0.4 }, { x: 0.6, y: -0.4 }, { x: 0.6, y: -0.1 }, { x: -0.1, y: -0.1 }, { x: -0.1, y: 0.6 }, { x: -0.4, y: 0.6 }]
export const notched = Shape.polygon(corners)

export const shape2D = (r: Random): Shape.Shape => r.one<() => Shape.Shape>([
  () => Shape.circle(r.between(0.1, 0.5)), () => Shape.box(r.between(0.1, 1), r.between(0.1, 1)), () => Shape.capsule(r.between(0.1, 0.6), r.between(0.1, 0.3)),
  () => notched, () => Shape.polygon([{ x: -0.4, y: -0.3 }, { x: 0.5, y: -0.3 }, { x: 0.1, y: 0.5 }])
])()
export function joint2D(r: Random, parent: Joint.Definition["parent"]): Joint.Definition {
  const base = { parent, parentAnchor: { x: r.between(-0.5, 0.5), y: 0.3 }, anchor: { x: 0, y: 0.6 }, contacts: r.next() < 0.3 }
  const drive = {
    ...r.next() < 0.5 && { limits: [-0.5, 0.7] as const }, ...r.next() < 0.5 && { motor: { speed: r.between(-3, 3), factor: 50 } }
  }
  return r.one<() => Joint.Definition>([
    () => ({ kind: "fixed", ...base, rotation: r.between(-3, 3) }), () => ({ kind: "revolute", ...base, ...drive }),
    () => ({ kind: "prismatic", ...base, axis: { x: 1, y: 0.3 }, ...drive }),
    () => ({ kind: "rope", ...base, length: 1.5 }), () => ({ kind: "spring", ...base, length: 1, stiffness: 30, damping: 2 })
  ])()
}
