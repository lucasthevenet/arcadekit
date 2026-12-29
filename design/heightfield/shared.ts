// What the measurements share. Run each with `taskset -c 2 node design/heightfield/<name>.ts` after `pnpm run build:physics`.
import { Effect } from "effect"
import { Noise } from "arcadekit/math"
import { Physics3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"

export type Solver = Physics3D.Solver
export type Snapshot = Physics3D.Snapshot
export const dt = 1 / 60

/** Hills of up to 10 m, with small ones on them. */
export const hill = (x: number, z: number) => 10 * Noise.simplex(7, { size: 40, octaves: 4 }, x, z)
export const field = (n: number, cell = 1, height: (x: number, z: number) => number | null = hill, m = n) =>
  Shape.heightfield({ cell, columns: n, rows: m, height })
/** The same triangles as `Shape.mesh`, which is what a game has to do today. */
export const asMesh = (ground: Shape.Heightfield) => Shape.mesh(Shape.read(ground))

/** The two sides of each comparison: the ground as it is, and the same triangles as a mesh. */
export const sides = [["heightfield", (ground: Shape.Heightfield): Shape.Surface => ground], ["mesh", asMesh]] as const

export const time = (use: () => void) => { const at = performance.now(); use(); return performance.now() - at }
export function stats(of: readonly number[]) {
  const sorted = [...of].sort((a, b) => a - b), at = (part: number) => +sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))]!.toPrecision(3)
  return `${at(0.5)} (${at(0.1)} to ${at(0.9)})`
}
export const withSolver = <A>(use: (solver: Solver) => A) =>
  Effect.runPromise(Effect.map(Physics3D.Engine, use).pipe(Effect.provide(Jolt3D.layer)))
