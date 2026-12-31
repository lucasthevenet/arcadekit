/** A land as a mesh for each 32 by 32 of its cells, as far from the camera as it is drawn. */
import * as T from "three"
import type { Land } from "arcadekit/land"
import { type LandCorners, landCorners } from "arcadekit/Utils"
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

/** The mesh of some cells, from their first corner on. Nothing when all of them are holes. */
function geometryOf({ cell, x, z, wide, deep, height }: LandCorners, a: number, b: number): T.BufferGeometry | undefined {
  const right = Math.min(size, wide - a * size), low = Math.min(size, deep - b * size), across = right + 1, count = across * (low + 1)
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3), uv = new Float32Array(count * 2), index: number[] = []
  const up = new T.Vector3(), there: boolean[] = []
  let some: number | undefined
  for (let q = 0, n = 0; q <= low; q++) for (let p = 0; p <= right; p++, n++) {
    const i = a * size + p, j = b * size + q, own = height(i, j)
    there.push(own !== undefined)
    some ??= own
    // The neighbours count also where they are in another mesh, so no light shows where one ends.
    const rise = (before: number | undefined, after: number | undefined) => own === undefined ? 0
      : ((after ?? own) - (before ?? own)) / (before === undefined || after === undefined ? cell : 2 * cell)
    up.set(-rise(height(i - 1, j), height(i + 1, j)), 1, -rise(height(i, j - 1), height(i, j + 1))).normalize().toArray(normal, n * 3)
    position.set([p * cell, own ?? NaN, q * cell], n * 3)
    uv.set([x + i * cell, -(z + j * cell)], n * 2)
  }
  for (let q = 0; q < low; q++) for (let p = 0; p < right; p++) {
    const first = q * across + p, below = first + across, last = below + 1
    if (!there[first] || !there[last]) continue
    if (there[below]) index.push(first, below, last)
    if (there[first + 1]) index.push(first, last, first + 1)
  }
  if (index.length === 0) return undefined
  // What is in no triangle still counts for how large the mesh is.
  for (let n = 0; n < count; n++) if (!there[n]) position[n * 3 + 1] = some!
  const geometry = new T.BufferGeometry()
  geometry.setAttribute("position", new T.BufferAttribute(position, 3))
  geometry.setAttribute("normal", new T.BufferAttribute(normal, 3))
  geometry.setAttribute("uv", new T.BufferAttribute(uv, 2))
  geometry.setIndex(new T.BufferAttribute(new Uint16Array(index), 1))
  return geometry
}

interface Part {
  readonly a: number
  readonly b: number
  /** The heights that it was made of: its own, and those around it for the light. */
  readonly from: readonly unknown[]
  readonly mesh: T.Mesh | undefined
}

/** Three asks an `LOD` for each picture what it is made of, with the camera that looks. */
class Around extends T.LOD {
  constructor(private readonly look: (camera: T.Camera) => void) { super() }
  override update(camera: T.Camera) { this.look(camera) }
}

export function landOf() {
  const parts = new Map<string, Part>(), at = new T.Vector3()
  let shown: { readonly land: Land.Land; readonly corners: LandCorners; readonly material: T.Material; readonly look: LandLook } | undefined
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

  const object = new Around(camera => {
    if (!shown) return
    const { corners, look } = shown, { cell, x, z, wide, deep } = corners, side = size * cell, reach = look.reach ?? 512 * cell
    at.setFromMatrixPosition(camera.matrixWorld)
    /** How far the camera is beside the nearest place of a mesh. */
    const away = (a: number, b: number) => {
      const beside = (at: number, from: number) => Math.max(from - at, at - from - side, 0)
      return Math.hypot(beside(at.x, x + a * side), beside(at.z, z + b * side))
    }
    // What was just left is kept a little longer, so nothing is made again and again on the edge.
    for (const [key, part] of parts) if (away(part.a, part.b) > reach + side) drop(key, part)
    const range = (at: number, from: number, cells: number) =>
      [Math.max(0, Math.floor((at - reach - from) / side)), Math.min(Math.ceil(cells / size) - 1, Math.floor((at + reach - from) / side))] as const
    const [left, right] = range(at.x, x, wide), [near, far] = range(at.z, z, deep)
    for (let b = near; b <= far; b++) for (let a = left; a <= right; a++) {
      const key = `${a},${b}`
      if (parts.has(key) || away(a, b) > reach) continue
      const geometry = geometryOf(corners, a, b), mesh = geometry && throws(new T.Mesh(geometry))
      parts.set(key, { a, b, from: fromOf(a, b), mesh })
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
    update(land: Land.Land, material: T.Material, look: LandLook) {
      const { reach } = look
      if (reach !== undefined && !(reach > 0 && reach < Infinity)) throw new RangeError(`Invalid reach ${reach}`)
      const before = shown
      if (before?.land !== land) {
        const corners = landCorners(land), last = before?.corners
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
