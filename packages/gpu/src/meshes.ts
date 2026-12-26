import type { Corners, MeshData } from "./types.js"
import { cast } from "./declare.js"
import { kinds, type Values } from "./kinds.js"
import { type Store, usage } from "./memory.js"

/** How many meshes one block has room for. A bundle draws all of them, so it stays as it is when a mesh comes or goes. */
export const seats = 64
/** Bytes for corners. A block that is full is followed by one four times as large, up to `most`. */
const least = 1 << 16, most = 1 << 22

/** What is free of something, from where on and how much. */
export function space(size: number) {
  const free: { at: number; size: number }[] = [{ at: 0, size }]
  return {
    take(size: number) {
      const i = free.findIndex(one => one.size >= size)
      const found = free[i]
      if (!found) return undefined
      const { at } = found
      found.at += size
      found.size -= size
      if (!found.size && free.length > 1) free.splice(i, 1)
      return at
    },
    give(at: number, size: number) {
      if (!size) return
      const i = free.findIndex(one => one.at > at)
      const next = i < 0 ? free.length : i
      free.splice(next, 0, { at, size })
      for (const k of [next, next - 1]) {
        const one = free[k], two = free[k + 1]
        if (!one || !two || one.at + one.size !== two.at) continue
        one.size += two.size
        free.splice(k + 1, 1)
      }
    }
  }
}

/** Two buffers with the corners and indices of many meshes. */
export interface Block {
  readonly vertex: GPUBuffer
  readonly index: GPUBuffer
  readonly corners: ReturnType<typeof space>
  readonly indices: ReturnType<typeof space>
  readonly free: number[]
  calm: number
}
export interface Mesh {
  readonly data: MeshData
  readonly block: Block
  readonly seat: number
  /** Its first corner and index, and how many it has. */
  readonly corner: number
  readonly corners: number
  readonly index: number
  readonly indices: number
  /** How far it goes from where its row stands. */
  readonly reach: number
  users: number
}

/** Every array that has been in a mesh has a number of its own. */
const numbers = new WeakMap<object, number>()
let count = 0

/** All meshes that have the same at each corner, for every picture of a device. */
export class Meshes {
  readonly layout: GPUVertexBufferLayout
  readonly blocks: (Block | undefined)[] = []
  private readonly held = new Map<string, Mesh>()
  private readonly stride: number

  constructor(private readonly store: Store, private readonly corners: Corners) {
    let offset = 0
    const attributes = Object.values(corners).map((kind, shaderLocation) => {
      const attribute = { shaderLocation, offset, format: kinds[kind].vertex! }
      offset += kinds[kind].size
      return attribute
    })
    this.stride = offset
    this.layout = { arrayStride: offset, attributes }
  }

  use(data: MeshData): Mesh {
    const key = this.keyOf(data), known = this.held.get(key)
    if (known) {
      known.users++
      return known
    }
    const { packed, reach } = this.pack(data), corners = packed.length * 4 / this.stride
    const indices = data.indices instanceof Uint32Array ? data.indices : Uint32Array.from(data.indices)
    for (const index of indices) {
      if (index >= corners) throw new RangeError(`An index of a mesh names corner ${index}, and there are ${corners}`)
    }
    const place = this.placeIn(corners, indices.length), { queue } = this.store.device
    queue.writeBuffer(place.block.vertex, place.corner * this.stride, packed)
    queue.writeBuffer(place.block.index, place.index * 4, indices.buffer, indices.byteOffset, indices.byteLength)
    const mesh = { ...place, data, seat: place.block.free.pop()!, corners, indices: indices.length, reach, users: 1 }
    this.held.set(key, mesh)
    return mesh
  }
  drop(mesh: Mesh) { mesh.users-- }

  /** The same arrays are the same mesh, whatever object they come in. */
  private keyOf(data: MeshData) {
    return [data.indices, ...Object.keys(this.corners).map(name => data[name])].map(array => {
      let number = array && numbers.get(array)
      if (array && !number) numbers.set(array, number = ++count)
      return number
    }).join()
  }

  /** Corner by corner, as the card reads them. */
  private pack(data: MeshData) {
    const wide = this.stride / 4, corners = data.position.length / 3
    const packed = new Float32Array(corners * wide), words = new Uint32Array(packed.buffer)
    let column = 0, reach = 0
    for (const [name, kind] of Object.entries(this.corners)) {
      const { numbers, size, vertex, write } = kinds[kind], from = data[name]!
      if (from.length !== corners * numbers) {
        throw new TypeError(`A mesh has ${from.length} numbers for ${JSON.stringify(name)}, and ${corners} corners need ${corners * numbers}`)
      }
      const into = vertex!.startsWith("float") ? packed : words
      for (let i = 0; i < corners; i++) {
        const at = i * wide + column
        if (kind === "color") write(packed, words, at, cast<Values[string]>(from[i]))
        else for (let k = 0; k < numbers; k++) into[at + k] = from[i * numbers + k]!
      }
      column += size / 4
    }
    for (let i = 0; i < corners * 3; i += 3) {
      reach = Math.max(reach, data.position[i]! ** 2 + data.position[i + 1]! ** 2 + data.position[i + 2]! ** 2)
    }
    return { packed, reach: Math.sqrt(reach) }
  }

  private placeIn(corners: number, indices: number) {
    for (const block of this.blocks) {
      if (!block?.free.length) continue
      const corner = block.corners.take(corners)
      if (corner === undefined) continue
      const index = block.indices.take(indices)
      if (index !== undefined) return { block, corner, index }
      block.corners.give(corner, corners)
    }
    const { device } = this.store
    // A block without a free seat was large enough, so it asks for no larger one.
    const full = Math.max(0, ...this.blocks.map(block => block?.free.length ? block.vertex.size : 0))
    const size = Math.max(least, Math.min(full * 4, most), corners * this.stride, indices * 8)
    if (size > device.limits.maxBufferSize) {
      throw new RangeError(`A mesh with ${corners} corners needs ${size} bytes, and this graphics card has ${device.limits.maxBufferSize}`)
    }
    const block: Block = {
      vertex: device.createBuffer({ label: "corners of meshes", size, usage: usage.corners }),
      index: device.createBuffer({ label: "indices of meshes", size: size / 2, usage: usage.indices }),
      corners: space(Math.floor(size / this.stride)), indices: space(Math.floor(size / 8)),
      free: Array.from({ length: seats }, (_, i) => seats - 1 - i), calm: 0
    }
    const hole = this.blocks.indexOf(undefined)
    this.blocks[hole < 0 ? this.blocks.length : hole] = block
    return { block, corner: block.corners.take(corners)!, index: block.indices.take(indices)! }
  }

  /** After each picture. What nobody uses makes room, and a block that stays empty for `patience` pictures is given back. */
  rest(patience = this.store.patience) {
    for (const [key, mesh] of this.held) {
      if (mesh.users) continue
      this.held.delete(key)
      mesh.block.corners.give(mesh.corner, mesh.corners)
      mesh.block.indices.give(mesh.index, mesh.indices)
      mesh.block.free.push(mesh.seat)
    }
    for (const [i, block] of this.blocks.entries()) {
      if (!block) continue
      if (block.free.length < seats) block.calm = 0
      else if (++block.calm >= patience) {
        this.store.later(block.vertex)
        this.store.later(block.index)
        this.blocks[i] = undefined
      }
    }
    while (this.blocks.length && !this.blocks.at(-1)) this.blocks.pop()
  }
}
