import R from "@dimforge/rapier3d-compat"
import * as Result from "effect/Result"
import * as Base64 from "effect/encoding/Base64"
import { Quat, Vec3 } from "arcadekit/math"
import type { Body, Shape } from "arcadekit/physics/3d"
import type { Live } from "../../internal/bodies.js"

/**
 * Where the collider of a field sits in its body. A ball or a ray exactly on the line between two cells can slip through,
 * and games often place things at whole numbers. A tenth of a millimetre off, the lines miss them. More than 128 m from
 * the origin it takes more, at least 8 steps of an f32.
 */
export function aside({ width, depth }: Shape.Heightfield, { x, y, z }: Vec3.Vec3) {
  const farthest = Math.max(width, depth) / 2 + Math.max(Math.abs(x), Math.abs(y), Math.abs(z))
  const shift = Math.max(2 ** -13, farthest * 2 ** -20)
  return Vec3.make(shift, 0, 1.7 * shift)
}

/** One height per corner, row by row. */
function decode({ heights }: Shape.Heightfield) {
  const bytes = Result.getOrThrow(Base64.decode(heights))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return Float32Array.from({ length: bytes.byteLength / 4 }, (_, i) => view.getFloat32(4 * i, true))
}

export function heightfield(shape: Shape.Heightfield): R.Shape {
  const { width, depth, columns, rows } = shape
  const byRow = decode(shape)
  // Rapier wants column after column.
  const byColumn = byRow.map((_, i) => byRow[(i % (rows + 1)) * (columns + 1) + Math.floor(i / (rows + 1))]!)
  // Without the flag, bodies hop over the edges between triangles, even on flat ground.
  return new R.Heightfield(rows, columns, byColumn, { x: width, y: 1, z: depth }, R.HeightFieldFlags.FIX_INTERNAL_EDGES)
}

/** Every n-th corner from 0 on and the last one, in at most `most` steps. */
function spread(cells: number, most: number) {
  const n = Math.ceil(cells / most)
  return Array.from({ length: Math.ceil(cells / n) + 1 }, (_, i) => Math.min(i * n, cells))
}

/** The segments of a grid on the ground, at most 32 lines each way. */
function grid(collider: R.Collider, shape: Shape.Heightfield) {
  const { width, depth, columns, rows } = shape
  const heights = decode(shape)
  const at = collider.translation(), turn = collider.rotation()
  const right = Quat.rotate(turn, Vec3.unitX), up = Quat.rotate(turn, Vec3.unitY), ahead = Quat.rotate(turn, Vec3.unitZ)
  const points: number[] = []
  function corner(column: number, row: number) {
    const x = column * width / columns - width / 2
    const y = heights[row * (columns + 1) + column]!
    const z = row * depth / rows - depth / 2
    points.push(
      at.x + x * right.x + y * up.x + z * ahead.x,
      at.y + x * right.y + y * up.y + z * ahead.y,
      at.z + x * right.z + y * up.z + z * ahead.z
    )
  }
  function line(corners: readonly number[], visit: (i: number) => void) {
    for (let i = 1; i < corners.length; i++) {
      visit(corners[i - 1]!)
      visit(corners[i]!)
    }
  }
  const across = spread(columns, 128), along = spread(rows, 128)
  for (const row of spread(rows, 31)) line(across, column => corner(column, row))
  for (const column of spread(columns, 31)) line(along, row => corner(column, row))
  return points
}

/** Rapier would draw every triangle of a field, and the inspector would need up to a second to paint them. */
export function lines({ world, colliders }: Live<R.World, Body.Definition>): Float32Array {
  const { vertices } = world.debugRender(undefined, c => colliders.get(c.handle)!.config.shape.kind !== "heightfield")
  const grids = Array.from(colliders.values()).flatMap(({ collider, config: { shape } }) =>
    shape.kind === "heightfield" ? grid(world.getCollider(collider), shape) : [])
  if (!grids.length) return vertices
  const all = new Float32Array(vertices.length + grids.length)
  all.set(vertices)
  all.set(grids, vertices.length)
  return all
}
