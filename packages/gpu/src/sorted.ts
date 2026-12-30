import type { Blend } from "./types.js"
import type { View } from "./eyes.js"
import { cellOf } from "./kinds.js"
import type { Mesh } from "./meshes.js"
import type { Painting, Sight } from "./sets.js"

/** Rows of one thing with one mesh that nothing has to be painted between. They lie one after the other in its `seen`. */
interface Run { readonly part: Part; readonly mesh: Mesh; readonly start: number; count: number }
interface Part {
  readonly sight: Sight
  /** Its rows that the eye sees, far to near. */
  rows: Uint32Array
  count: number
  /** Where its last run is. */
  last: number
}

/** A number has room for this many places behind the 32 bits of a depth. With more rows the depths get coarser. */
const places = 2 ** 21
const depth = new Float32Array(1), bits = new Uint32Array(depth.buffer)
/** A whole number below 2 ** 32 that is smaller the farther away something is. The bits of a float are in order already. */
function nearness(far: number) {
  // Two zeros are equally far away, and only one of them has a sign.
  depth[0] = far + 0
  const word = bits[0]!
  return word >>> 31 ? word : 0x7fffffff - word
}

/** Whether something is wholly on the wrong side of what an eye can see. */
function isOut(planes: Float32Array, x: number, y: number, z: number, reach: number) {
  for (let i = 0; i < 24; i += 4) {
    if (planes[i]! * x + planes[i + 1]! * y + planes[i + 2]! * z + planes[i + 3]! < -reach) return true
  }
  return false
}

/**
 * Things whose rows are painted far to near, whatever thing they belong to. Rows at the same depth come in the order of the
 * things in `sees`, and then in that of the list, so nothing that it knows of the last picture decides how this one looks.
 */
export class Sorted implements Painting {
  readonly solid = false
  private readonly parts: readonly Part[]
  private runs: Run[] = []
  /** The picture in which something last changed that this order comes from. */
  private made = -1

  constructor(private readonly sights: readonly Sight[]) {
    this.parts = sights.map(sight => ({ sight, rows: new Uint32Array(0), count: 0, last: -1 }))
  }
  get changed() { return Math.max(...this.sights.map(sight => sight.changed)) }

  prepare({ planes, changed }: View) {
    const newest = Math.max(changed, ...this.sights.map(sight => sight.placed))
    // Another light, or edges that shift, leave the order as it is.
    if (newest <= this.made) return []
    this.made = newest
    const { parts } = this, most = parts.reduce((sum, { sight: { copies: { rows } } }) => sum + (rows ? rows.count : 1), 0)
    const size = Math.max(places, most), coarse = places / size
    const keys = new Float64Array(most), partOf = new Uint32Array(most), rowOf = new Uint32Array(most)
    let count = 0
    for (const [i, part] of parts.entries()) {
      const { copies } = part.sight, { rows, thing } = copies, many = rows ? rows.count : 1
      const layout = thing.each?.layout, at = layout && cellOf(layout, "at")?.at, scale = layout && cellOf(layout, "size")
      const wide = layout ? layout.stride / 4 : 0, moves = thing.moves === "anywhere" ? Infinity : thing.moves
      const floats = rows && copies.list.floats
      part.rows = new Uint32Array(many)
      part.count = 0
      part.last = -1
      for (let row = 0; row < many; row++) {
        const mesh = copies.mesh(row)
        if (!mesh) continue
        let far = 0
        if (floats && at !== undefined) {
          const own = row * wide, x = floats[own + at]!, y = floats[own + at + 1]!, z = floats[own + at + 2]!
          let large = scale ? 0 : 1
          for (let k = 0; scale && k < scale.size; k++) large = Math.max(large, Math.abs(floats[own + scale.at + k]!))
          if (isOut(planes, x, y, z, (mesh.reach + moves) * large)) continue
          // The first plane faces the way in which the eye looks.
          far = planes[0]! * x + planes[1]! * y + planes[2]! * z
        }
        keys[count] = Math.floor(nearness(far) * coarse) * size + count
        partOf[count] = i
        rowOf[count++] = row
      }
    }
    // Plain numbers sort faster than rows that are compared, and as fast after the camera has jumped.
    this.divide(keys.subarray(0, count).sort(), size, partOf, rowOf)
    for (const { sight: { seen }, rows, count } of parts) {
      seen.fit(rows.byteLength)
      seen.write(rows, 0, count)
    }
    return []
  }

  /** Hand each row to its thing, and begin a run wherever another thing has to come in between. */
  private divide(keys: Float64Array, size: number, partOf: Uint32Array, rowOf: Uint32Array) {
    const { parts } = this, runs: Run[] = []
    let blend: Blend | undefined, first = 0
    for (const key of keys) {
      const place = key % size, part = parts[partOf[place]!]!, row = rowOf[place]!, { copies } = part.sight, mesh = copies.mesh(row)!
      if (copies.thing.blend !== blend) first = runs.length
      blend = copies.thing.blend
      // Light that is only added can go along with what was added before, back to where something else was painted.
      const run = part.last >= (blend === "over" ? Math.max(first, runs.length - 1) : first) ? runs[part.last] : undefined
      if (run?.mesh === mesh) run.count++
      else {
        part.last = runs.length
        runs.push({ part, mesh, start: part.count, count: 1 })
      }
      part.rows[part.count++] = row
    }
    this.runs = runs
  }

  paint(pass: GPURenderPassEncoder) {
    const groups = new Map(this.parts.filter(part => part.count).map(part => [part, part.sight.bound]))
    let before: Run | undefined
    for (const run of this.runs) {
      const { part, mesh, start, count } = run
      if (part !== before?.part) {
        pass.setPipeline(part.sight.made.pipeline)
        pass.setBindGroup(0, groups.get(part)!)
      }
      if (mesh.block !== before?.mesh.block) {
        pass.setVertexBuffer(0, mesh.block.vertex)
        pass.setIndexBuffer(mesh.block.index, "uint32")
      }
      pass.drawIndexed(mesh.indices, count, mesh.index, mesh.corner, start)
      before = run
    }
  }

  rest() {
    // Another buffer has nothing in it.
    for (const { seen } of this.sights) if (seen.rest()) this.made = -1
  }
  destroy() { for (const { seen } of this.sights) seen.destroy() }
}
