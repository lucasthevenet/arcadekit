import type { Quat, Vec3 } from "arcadekit/math"
import wasm from "#jolt"

/** Pointers into the memory of the module. */
export type World = number & { readonly World: unique symbol }
export type Joint = number & { readonly Joint: unique symbol }

/** The functions of `native/jolt.cpp`, which explains each. */
interface Exports {
  readonly memory: WebAssembly.Memory
  readonly _initialize: () => void
  readonly in: (words: number) => number
  readonly out: () => number
  readonly shape: () => number
  readonly unshape: (shape: number) => void
  readonly create: (bodies: number, contacts: number, x: number, y: number, z: number, unit: number, flat: number) => World
  readonly destroy: (world: World) => void
  readonly addBody: (world: World, id: number, shape: number, flags: number, groups: number) => number
  readonly removeBody: (world: World, id: number) => void
  readonly wake: (world: World, id: number) => void
  readonly join: (world: World, parent: number, body: number) => Joint
  readonly unjoin: (world: World, joint: Joint) => void
  readonly orderJoints: (world: World, count: number) => void
  readonly step: (world: World, rows: number, pairs: number, dt: number, substeps: number) => number
  readonly save: (world: World) => number
  readonly savedBytes: () => number
  readonly load: (world: World, length: number) => number
  readonly filter: (sensors: number, grouped: number, groups: number, excluded: number) => void
  readonly castRay: (world: World) => number
  readonly castShape: (world: World, shape: number) => number
  readonly overlap: (world: World, shape: number) => number
  readonly pointIn: (world: World) => number
  readonly manifolds: (world: World, a: number, b: number) => number
  readonly move: (world: World, body: number, flags: number) => number
  readonly lines: (world: World) => number
  readonly land: (from: number, cell: number, x: number, z: number, firstX: number, firstZ: number, pieces: number) => number
  readonly landTiles: (land: number, count: number) => void
  readonly landWanted: (land: number) => number
  readonly landField: (land: number, column: number, row: number) => number
  readonly stand: (world: World, land: number) => number
  readonly stir: (world: World, left: number, near: number, right: number, far: number) => void
}

/** JSON has no -0, and the bytes of the solver do. A peer that joins would differ. */
export const xyz = ({ x, y, z }: Vec3.Vec3) => [x + 0, y + 0, z + 0] as const
export const xyzw = ({ x, y, z, w }: Quat.Quat) => [x + 0, y + 0, z + 0, w + 0] as const

/** Words for the next call, floats and integers one after another. */
export class Words {
  private floats = new Float32Array(1024)
  private integers = new Uint32Array(this.floats.buffer)
  length = 0

  private room(more: number) {
    if (this.length + more <= this.floats.length) return
    const grown = new Uint32Array(Math.max(this.floats.length * 2, this.length + more))
    grown.set(this.integers)
    this.integers = grown
    this.floats = new Float32Array(grown.buffer)
  }
  f(...values: readonly number[]) {
    this.room(values.length)
    for (const value of values) this.floats[this.length++] = value
    return this
  }
  u(...values: readonly number[]) {
    this.room(values.length)
    for (const value of values) this.integers[this.length++] = value
    return this
  }
  all(values: Float32Array | Uint32Array) {
    this.room(values.length)
    const into = values instanceof Float32Array ? this.floats : this.integers
    into.set(values, this.length)
    this.length += values.length
    return this
  }
  take(): Uint32Array {
    const words = this.integers.subarray(0, this.length)
    this.length = 0
    return words
  }
}

export interface Native extends Exports {
  readonly words: Words
  /** Hand the words over to the next call. */
  readonly send: () => void
  readonly floats: (length: number) => Float32Array
  readonly integers: (length: number) => Uint32Array
}

async function open(): Promise<Native> {
  const text = atob(wasm), bytes = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i)
  const { instance } = await WebAssembly.instantiate(bytes, {
    env: { emscripten_notify_memory_growth: () => {} },
    // Only a profiler of Jolt would ask, and nothing here may depend on a clock.
    wasi_snapshot_preview1: { clock_time_get: () => 52 }
  })
  const exports = instance.exports as unknown as Exports
  exports._initialize()
  const words = new Words()
  return {
    ...exports, words,
    send() {
      const { length } = words, at = exports.in(length)
      new Uint32Array(exports.memory.buffer, at, length).set(words.take())
    },
    floats: length => new Float32Array(exports.memory.buffer, exports.out(), length),
    integers: length => new Uint32Array(exports.memory.buffer, exports.out(), length)
  }
}

let opened: Promise<Native> | undefined
/** One module for the program. A failed start can be tried again. */
export const native = () => opened ??= open().catch(error => {
  opened = undefined
  throw error
})
