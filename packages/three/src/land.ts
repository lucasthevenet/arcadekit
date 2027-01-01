/** A land as a mesh for each 32 by 32 of its cells, as far from the camera as it is drawn. */
import * as T from "three"
import type { Land } from "arcadekit/land"
import { cornersOf, type LandCorners } from "arcadekit/Utils"
import { throws } from "./lights.js"

export interface LandLook {
  /** How far around the camera it is drawn, in units of the world. Defaults to the length of 512 cells. */
  readonly reach?: number
  readonly visible?: boolean
  readonly renderOrder?: number
  readonly castShadow?: boolean
  readonly receiveShadow?: boolean
}

/** Cells along one side of a mesh. */
const size = 32
/** How many meshes are made for one picture. The nearest come first, so a page does not stand still when it opens. */
const most = 32

/** The triangles of some cells, row by row. `across` is the number of corners in a row, and `there` leaves out holes. */
function trianglesOf(right: number, low: number, across: number, there?: (corner: number) => boolean) {
  const index: number[] = []
  for (let q = 0; q < low; q++) for (let p = 0; p < right; p++) {
    const first = q * across + p, below = first + across, last = below + 1
    if (there && !(there(first) && there(last))) continue
    if (!there || there(below)) index.push(first, below, last)
    if (!there || there(first + 1)) index.push(first, last, first + 1)
  }
  return Uint16Array.from(index)
}
const whole = trianglesOf(size, size, size + 1)

/** The mesh of some cells, from their first corner on. Nothing when all of them are holes. */
function geometryOf({ cell, x, z, wide, deep, height }: LandCorners, a: number, b: number): T.BufferGeometry | undefined {
  const right = Math.min(size, wide - a * size), low = Math.min(size, deep - b * size), across = right + 1, count = across * (low + 1)
  // The corners around it count too, so no light shows where one mesh ends.
  const row = across + 2, all = new Float64Array(row * (low + 3))
  let holes = false, some = NaN
  for (let q = 0; q < low + 3; q++) for (let p = 0; p < row; p++) {
    const own = height(a * size + p - 1, b * size + q - 1)
    all[q * row + p] = own ?? NaN
    if (p === 0 || q === 0 || p > across || q > low + 1) continue
    if (own === undefined) holes = true
    else some = own
  }
  if (Number.isNaN(some)) return undefined
  const at = (corner: number) => (Math.floor(corner / across) + 1) * row + corner % across + 1
  const index = holes || right < size || low < size
    ? trianglesOf(right, low, across, corner => !Number.isNaN(all[at(corner)]!)) : whole.slice()
  if (index.length === 0) return undefined

  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), uv = new Float32Array(count * 2)
  /** How steep it is at a corner, from its neighbours that are there. */
  const slope = (n: number, step: number) => {
    const own = all[n]!, before = all[n - step]!, after = all[n + step]!
    if (Number.isNaN(before)) return Number.isNaN(after) ? 0 : (after - own) / cell
    return Number.isNaN(after) ? (own - before) / cell : (after - before) / (2 * cell)
  }
  for (let n = 0; n < count; n++) {
    const p = n % across, q = (n - p) / across, from = at(n), own = all[from]!, there = !Number.isNaN(own)
    // What is in no triangle still counts for how large the mesh is.
    position[n * 3] = p * cell
    position[n * 3 + 1] = there ? own : some
    position[n * 3 + 2] = q * cell
    const left = there ? -slope(from, 1) : 0, toward = there ? -slope(from, row) : 0, length = Math.hypot(left, 1, toward)
    normal[n * 3] = left / length
    normal[n * 3 + 1] = 1 / length
    normal[n * 3 + 2] = toward / length
    uv[n * 2] = x + (a * size + p) * cell
    uv[n * 2 + 1] = -(z + (b * size + q) * cell)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.BufferAttribute(position, 3))
  geometry.setAttribute("normal", new T.BufferAttribute(normal, 3))
  geometry.setAttribute("uv", new T.BufferAttribute(uv, 2))
  geometry.setIndex(new T.BufferAttribute(index, 1))
  return geometry
}

interface Part {
  readonly a: number
  readonly b: number
  /** The heights that it was made of: its own, and those around it for the light. */
  readonly from: readonly unknown[]
  readonly mesh: T.Mesh | undefined
  /** Whether a camera came near it since the last picture. */
  near: boolean
}

/** Three asks an `LOD` for each picture what it is made of, with the camera that looks. */
class Around extends T.LOD {
  constructor(private readonly look: (camera: T.Camera) => void) { super() }
  override update(camera: T.Camera) { this.look(camera) }
}

export function landOf() {
  const parts = new Map<string, Part>(), at = new T.Vector3()
  let shown: { readonly land: Land.Land | Land.Shown; readonly corners: LandCorners; readonly material: T.Material; readonly look: LandLook } | undefined
  let looked = false
  const drop = (key: string, { mesh }: Part) => {
    parts.delete(key)
    mesh?.removeFromParent()
    mesh?.geometry.dispose()
  }
  const dress = (mesh: T.Mesh) => {
    const { material, look: { castShadow = false, receiveShadow = false, renderOrder = 0 } } = shown!
    Object.assign(mesh, { material, castShadow, receiveShadow, renderOrder })
  }
  const fromOf = (a: number, b: number) => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(x => shown!.corners.tile(a + x, b + y)))

  // Another camera can look at the same scene while three draws it, such as that of a mirror. So nothing is taken away here.
  const object = new Around(camera => {
    if (!shown) return
    looked = true
    const { corners, look } = shown, { cell, x, z, wide, deep } = corners, side = size * cell, reach = look.reach ?? 512 * cell
    at.setFromMatrixPosition(camera.matrixWorld)
    // What was just left is kept a little longer, so nothing is made again and again on the edge.
    const keeps = reach + side, missing: { readonly key: string; readonly a: number; readonly b: number; readonly away: number }[] = []
    const range = (at: number, from: number, cells: number) =>
      [Math.max(0, Math.floor((at - keeps - from) / side)), Math.min(Math.ceil(cells / size) - 1, Math.floor((at + keeps - from) / side))] as const
    const beside = (at: number, from: number) => Math.max(from - at, at - from - side, 0)
    const [left, right] = range(at.x, x, wide), [near, far] = range(at.z, z, deep)
    for (let b = near; b <= far; b++) for (let a = left; a <= right; a++) {
      const away = Math.hypot(beside(at.x, x + a * side), beside(at.z, z + b * side))
      if (away > keeps) continue
      const key = `${a},${b}`, part = parts.get(key)
      if (part) part.near = true
      else if (away <= reach) missing.push({ key, a, b, away })
    }
    for (const { key, a, b } of missing.sort((a, b) => a.away - b.away).slice(0, most)) {
      const geometry = geometryOf(corners, a, b), mesh = geometry && throws(new T.Mesh(geometry))
      parts.set(key, { a, b, from: fromOf(a, b), mesh, near: true })
      if (!mesh) continue
      mesh.name = key
      mesh.position.set(x + a * side, 0, z + b * side)
      dress(mesh)
      object.add(mesh)
      mesh.updateMatrixWorld()
    }
  })

  return {
    object,
    /** Asked for once for each picture, before it is drawn. */
    update(land: Land.Land | Land.Shown, material: T.Material, look: LandLook) {
      const { reach } = look
      if (reach !== undefined && !(reach > 0 && reach < Infinity)) throw new RangeError(`Invalid reach ${reach}`)
      // Without a camera that looked, such as while it is hidden, nobody went away from it.
      if (looked) for (const [key, part] of parts) {
        if (!part.near) drop(key, part)
        part.near = false
      }
      looked = false
      const before = shown
      if (before?.land !== land) {
        const corners = cornersOf(land), last = before?.corners
        shown = { land, corners, material, look }
        const same = last && (["cell", "x", "z", "wide", "deep"] as const).every(name => last[name] === corners[name])
        for (const [key, part] of parts) {
          if (!same || fromOf(part.a, part.b).some((tile, i) => tile !== part.from[i])) drop(key, part)
        }
      } else shown = { ...before, material, look }
      for (const { mesh } of parts.values()) if (mesh) dress(mesh)
    },
    dispose() {
      for (const [key, part] of parts) drop(key, part)
    }
  }
}
