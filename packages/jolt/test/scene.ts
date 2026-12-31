import { Effect } from "effect"
import { Quat, Vec2, Vec3 } from "arcadekit/math"
import { Body, type Joint, Physics3D, Shape } from "arcadekit/physics/3d"
import { Jolt3D } from "@arcadekit/jolt/3d"

type Row = { -readonly [K in "entity" | "body" | "pose" | "velocity" | "impulse"]: Physics3D.Row[K] } & { pace?: number }
export type Numbers = { -readonly [K in keyof Body.Motion]: Body.Motion[K] }

/** The same in other objects, as after a checkpoint. What hangs on a symbol, such as the triangles of a mesh, is in both. */
export function copyOf<A>(value: A): A {
  if (typeof value !== "object" || value === null) return value
  const copy = (Array.isArray(value) ? [...value] : { ...value }) as Record<string, unknown>
  for (const name of Object.keys(copy)) copy[name] = copyOf(copy[name])
  return copy as A
}

interface AnyRow { readonly entity: Physics3D.Row["entity"] }
/** The rows of a world, without a world. */
export class Stage<Row extends AnyRow> {
  readonly rows: Row[] = []
  private readonly generations: number[] = []

  protected add<R extends Row>(make: (entity: AnyRow["entity"]) => R): R {
    const free = this.generations.findIndex((_, i) => !this.rows.some(r => r.entity.index === i))
    const index = free < 0 ? this.generations.length : free, generation = this.generations[index] = (this.generations[index] ?? 0) + 1
    const row = make({ index, generation } as AnyRow["entity"])
    this.rows.push(row)
    this.rows.sort((a, b) => a.entity.index - b.entity.index)
    return row
  }
  despawn(row: Row) {
    this.rows.splice(this.rows.indexOf(row), 1)
  }
  /** The same rows in other objects, as after a checkpoint. */
  copy(): Row[] {
    return copyOf(this.rows)
  }
}
export class Scene extends Stage<Row> {
  spawn(body: Body.Definition, initial: Body.Initial) {
    const { pose, velocity, impulse } = Body.at(body, initial)
    return this.add(entity => ({ entity, body, pose: floats(pose), velocity: floats(velocity), impulse: floats(impulse) }))
  }
}
export const floats = <A extends object>(of: A): A => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, Math.fround(v as number)])) as A
export const rowsOf = (rows: readonly Row[]) => ({ forEach: (f: (row: Row) => undefined) => { for (const row of rows) f(row) } }) as unknown as Physics3D.Rows

export const settings = (options?: Physics3D.Options): Physics3D.Settings => {
  const { gravity, lengthUnit, substeps } = Physics3D.define(options)
  return { gravity, lengthUnit, substeps }
}

export const withSolver = <A>(use: (solver: Physics3D.Solver) => A) =>
  Effect.runPromise(Effect.map(Physics3D.Engine, use).pipe(Effect.provide(Jolt3D.layer)))

/** Numbers that look random and are the same in every run. */
export function random(seed: number) {
  let s = seed >>> 0
  const next = () => {
    s = s + 0x6d2b79f5 >>> 0
    let t = Math.imul(s ^ s >>> 15, 1 | s)
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32
  }
  const between = (low: number, high: number) => low + next() * (high - low)
  return {
    next, between, one: <A>(of: readonly A[]) => of[Math.floor(next() * of.length)]!,
    vector: (size: number): Vec3.Vec3 => ({ x: between(-size, size), y: between(-size, size), z: between(-size, size) }),
    turn: () => Quat.normalize({ x: between(-1, 1), y: between(-1, 1), z: between(-1, 1), w: between(-1, 1) })
  }
}
export type Random = ReturnType<typeof random>

const solids = {
  sphere: (r: Random) => Shape.sphere(r.between(0.15, 0.5)),
  box: (r: Random) => Shape.box(r.between(0.2, 1), r.between(0.2, 1), r.between(0.2, 1)),
  capsule: (r: Random) => Shape.capsule(r.between(0.2, 1), r.between(0.1, 0.4)),
  cylinder: (r: Random) => Shape.cylinder(r.between(0.2, 1), r.between(0.15, 0.5)),
  cone: (r: Random) => Shape.cone(r.between(0.3, 1), r.between(0.2, 0.5)),
  hull: (r: Random) => Shape.hull(Array.from({ length: 12 }, () => r.vector(0.5)))
}
export const kinds = [...Object.keys(solids), "compound"] as readonly (keyof typeof solids | "compound")[]
export function solid(r: Random, kind = r.one(kinds)): Shape.Solid {
  if (kind !== "compound") return solids[kind](r)
  return Shape.compound([0, 1, 2].map(i => ({
    shape: solids[r.one(Object.keys(solids) as (keyof typeof solids)[])](r) as Shape.Primitive, position: { x: i * 0.4 - 0.4, y: r.between(-0.2, 0.2), z: 0 }, rotation: r.turn()
  })))
}

/** Hills of triangles, `cells` squares of `size` metres along each side. `Math.sin` would differ between browsers. */
export function hills(cells: number, size: number, height: number): Shape.Mesh {
  const vertices: number[] = [], triangles: number[] = [], n = cells + 1
  for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) {
    vertices.push((x - cells / 2) * size, height * Vec2.fromAngle(x * 0.7).y * Vec2.fromAngle(z * 0.9).x, (z - cells / 2) * size)
  }
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) {
    const a = z * n + x
    triangles.push(a, a + n, a + 1, a + 1, a + n, a + n + 1)
  }
  return Shape.mesh({ vertices, triangles })
}

export function joint(r: Random, parent: Joint.Definition["parent"]): Joint.Definition {
  const base = { parent, parentAnchor: r.vector(0.5), anchor: { x: 0, y: 1, z: 0 }, contacts: r.next() < 0.3 }
  const drive = {
    ...r.next() < 0.5 && { limits: [-0.5, 0.7] as const }, ...r.next() < 0.5 && { motor: { speed: r.between(-3, 3), factor: 50 } }
  }
  return r.one<() => Joint.Definition>([
    () => ({ kind: "fixed", ...base, rotation: r.turn() }), () => ({ kind: "revolute", ...base, axis: Vec3.unitZ, ...drive }),
    () => ({ kind: "prismatic", ...base, axis: Vec3.unitX, ...drive }), () => ({ kind: "spherical", ...base }),
    () => ({ kind: "rope", ...base, length: 1.5 }), () => ({ kind: "spring", ...base, length: 1, stiffness: 30, damping: 2 })
  ])()
}
