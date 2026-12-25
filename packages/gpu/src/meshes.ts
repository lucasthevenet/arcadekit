import type { Corners, MeshData } from "./types.js"
import { kinds } from "./kinds.js"
import { corners as cornerUsage, indices as indexUsage, space, type Store } from "./memory.js"

/** How many meshes one block holds. Every bundle records this many draws, so recording never depends on what is there. */
export const seats = 64
const first = 1 << 18
const later = 1 << 22

interface Block {
  readonly vertex: GPUBuffer
  readonly index: GPUBuffer
  readonly corners: ReturnType<typeof space>
  readonly indices: ReturnType<typeof space>
  readonly free: number[]
  meshes: number
  calm: number
}

/** One mesh in a block. */
export interface Held {
  readonly data: MeshData
  readonly block: Block
  readonly seat: number
  /** Where its corners and its indices begin, counted in corners and in indices. */
  readonly at: number
  readonly from: number
  readonly count: number
  readonly indices: number
  /** How far its farthest corner is from where its row stands. */
  readonly reach: number
  users: number
}

/** The meshes of one shape of corners. Every picture of a device shares them. */
export class Meshes {
  readonly attributes: GPUVertexAttribute[] = []
  readonly stride: number
  private readonly blocks: (Block | null)[] = []
  private readonly held = new Map<MeshData, Held>()

  constructor(private readonly store: Store, readonly corners: Corners) {
    let at = 0
    for (const [i, kind] of Object.values(corners).entries()) {
      const wide = kinds[kind].size / 4
      this.attributes.push({
        shaderLocation: i,
        offset: at,
        format: wide > 1 ? (`float32x${wide}` as GPUVertexFormat) : "float32"
      })
      at += wide * 4
    }
    this.stride = at
  }

  /** Where a mesh sits among all the blocks, which is what its indirect draw is written to. */
  order(held: Held) {
    return this.blocks.indexOf(held.block) * seats + held.seat
  }

  get count() {
    return this.blocks.length * seats
  }

  /** Which blocks hold a mesh at all, so a picture knows which bundles it needs. */
  blockOf(held: Held) {
    return this.blocks.indexOf(held.block)
  }

  buffers(block: number) {
    const one = this.blocks[block]
    return one && { vertex: one.vertex, index: one.index }
  }

  use(data: MeshData): Held {
    const known = this.held.get(data)
    if (known) {
      known.users++
      return known
    }
    const names = Object.keys(this.corners)
    const widths = names.map(name => kinds[this.corners[name]!].size / 4)
    const count = data.position.length / 3
    const packed = new Float32Array(count * this.stride / 4)
    let column = 0
    for (const [k, name] of names.entries()) {
      const from = data[name]
      if (!from) throw new TypeError(`A mesh has no ${JSON.stringify(name)}`)
      const wide = widths[k]!
      if (from.length < count * wide) throw new TypeError(`A mesh has too few numbers for ${JSON.stringify(name)}`)
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < wide; c++) packed[i * this.stride / 4 + column + c] = from[i * wide + c]!
      }
      column += wide
    }
    let reach = 0
    for (let i = 0; i < count; i++) {
      reach = Math.max(reach, Math.hypot(data.position[i * 3]!, data.position[i * 3 + 1]!, data.position[i * 3 + 2]!))
    }
    const list = data.indices instanceof Uint32Array ? data.indices : Uint32Array.from(data.indices)
    const block = this.room(count, list.length, packed.byteLength, list.byteLength)
    const at = block.corners.take(count)
    const from = block.indices.take(list.length)
    this.store.device.queue.writeBuffer(block.vertex, at * this.stride, packed)
    this.store.device.queue.writeBuffer(block.index, from * 4, list)
    this.store.tally.sent += packed.byteLength + list.byteLength
    block.meshes++
    const held: Held = {
      data,
      block,
      seat: block.free.pop()!,
      at,
      from,
      count,
      indices: list.length,
      reach,
      users: 1
    }
    this.held.set(data, held)
    return held
  }

  /** A block with room for one more mesh, or another block. */
  private room(count: number, indices: number, bytes: number, span: number): Block {
    for (const block of this.blocks) {
      if (!block?.free.length) continue
      const at = block.corners.take(count)
      if (at < 0) continue
      const from = block.indices.take(indices)
      if (from < 0) {
        block.corners.give(at, count)
        continue
      }
      block.corners.give(at, count)
      block.indices.give(from, indices)
      return block
    }
    const empty = !this.blocks.some(Boolean)
    const size = Math.max(empty ? first : later, bytes, span)
    const device = this.store.device
    const block: Block = {
      vertex: device.createBuffer({ label: "mesh corners", size, usage: cornerUsage() }),
      index: device.createBuffer({ label: "mesh indices", size: Math.max(size >> 1, span), usage: indexUsage() }),
      corners: space(Math.floor(size / this.stride)),
      indices: space(Math.max(size >> 3, indices)),
      free: Array.from({ length: seats }, (_, i) => seats - 1 - i),
      meshes: 0,
      calm: 0
    }
    this.store.tally.buffers += 2
    const hole = this.blocks.indexOf(null)
    if (hole < 0) this.blocks.push(block)
    else this.blocks[hole] = block
    return block
  }

  drop(held: Held) {
    if (--held.users) return
    this.held.delete(held.data)
    held.block.corners.give(held.at, held.count)
    held.block.indices.give(held.from, held.indices)
    held.block.free.push(held.seat)
    held.block.meshes--
  }

  /** Blocks that stayed empty go back to the card. */
  rest() {
    this.blocks.forEach((block, i) => {
      if (!block) return
      block.calm = block.meshes ? 0 : block.calm + 1
      if (block.calm <= this.store.patience) return
      this.store.later(block.vertex)
      this.store.later(block.index)
      this.blocks[i] = null
    })
  }

  destroy() {
    for (const block of this.blocks) {
      if (!block) continue
      block.vertex.destroy()
      block.index.destroy()
    }
    this.blocks.length = 0
    this.held.clear()
  }
}
