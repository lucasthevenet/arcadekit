import type { MeshData, Pixels } from "./types.js"
import type { ListNode } from "./declare.js"
import { numbersOf } from "./declare.js"
import { type Cell, type Datum, type Layout, layoutOf, pack } from "./kinds.js"
import type { Album, Store } from "./memory.js"
import { Room, rows as rowUsage } from "./memory.js"

type Given = { readonly [name: string]: unknown }

/**
 * One list as the card holds it: a row for every thing the view gives, in a buffer that grows and shrinks.
 *
 * A thing keeps its place by its `id`, or by where it stands in the list. `from` runs only when a thing is another
 * object than it was, and what it gives goes up only when its bytes differ.
 */
export class Rows {
  readonly layout: Layout
  readonly room: Room
  /** Goes up when the rows are no longer what they were, so whatever reads them knows to look again. */
  version = 0
  /** Which slots changed in the newest picture. */
  readonly changed: number[] = []

  private readonly cells: readonly Cell[]
  private readonly images: readonly string[]
  private readonly meshes: readonly string[]
  private cpu = new ArrayBuffer(0)
  private floats = new Float32Array(0)
  private words = new Uint32Array(0)
  private readonly scratch: Uint32Array
  private things: unknown[] = []
  private ids: (string | number)[] = []
  private slots = new Map<string | number, number>()
  /** What `from` gave for a slot, kept while the list holds a mesh or an image. */
  private gave: (Given | undefined)[] = []
  private stamps: number[] = []
  private stamp = 0
  private last: readonly unknown[] | null | undefined

  constructor(
    private readonly store: Store,
    readonly name: string,
    private readonly list: ListNode,
    private readonly album: { readonly [field: string]: Album }
  ) {
    this.layout = layoutOf(numbersOf(list))
    this.images = Object.keys(list.fields).filter(name => {
      const field = list.fields[name]
      return typeof field === "object" && field.kind === "image"
    })
    this.meshes = Object.keys(list.fields).filter(name => {
      const field = list.fields[name]
      return typeof field === "object" && field.kind === "mesh"
    })
    const images = new Set(this.images)
    this.cells = this.layout.cells.filter(cell => !images.has(cell.name))
    this.scratch = new Uint32Array(this.layout.stride >> 2)
    this.room = new Room(store, `the list ${JSON.stringify(name)}`, rowUsage())
  }

  get count() {
    return this.things.length
  }

  /** The mesh a slot gives, if the list has one. */
  meshAt(field: string, slot: number): MeshData | null {
    const given = this.gave[slot]?.[field]
    return given === undefined || given === null ? null : (given as MeshData)
  }

  private widen(slots: number) {
    const need = slots * this.layout.stride
    if (this.cpu.byteLength >= need) return
    const next = new ArrayBuffer(Math.max(need, this.cpu.byteLength * 2))
    new Uint8Array(next).set(new Uint8Array(this.cpu))
    this.cpu = next
    this.floats = new Float32Array(next)
    this.words = new Uint32Array(next)
  }

  private set(slot: number, thing: unknown) {
    const { stride } = this.layout
    this.widen(slot + 1)
    const given: Given = this.list.from(thing as never)
    const at = (slot * stride) >> 2
    this.scratch.set(this.words.subarray(at, at + this.scratch.length))
    pack(this.cells, this.floats, this.words, slot * stride, given as { readonly [name: string]: Datum })
    for (const field of this.images) {
      const was = this.gave[slot]?.[field]
      const now = given[field]
      const album = this.album[field]!
      if (now !== was) {
        if (was !== undefined && was !== null) album.drop(was as Pixels)
      }
      const layer = now === undefined || now === null ? 0 : album.use(now as Pixels)
      if (now !== was && was !== undefined && was !== null) album.drop(now as Pixels)
      this.words[at + (this.layout.where[field]! >> 2)] = layer
    }
    this.things[slot] = thing
    if (this.images.length || this.meshes.length) this.gave[slot] = given
    let same = true
    for (let i = 0; i < this.scratch.length && same; i++) same = this.scratch[i] === this.words[at + i]
    if (!same) this.changed.push(slot)
  }

  /** Take what the view gives and leave the card holding exactly that. */
  give(things: readonly unknown[] | null) {
    this.changed.length = 0
    const list = things ?? []
    if (list !== this.last) {
      const stamp = ++this.stamp
      const was = this.things.length
      for (let i = 0; i < list.length; i++) {
        const thing = list[i]
        const id = idOf(thing)
        let slot: number
        if (this.things[i] === thing) slot = i
        else if (id !== undefined && this.ids[i] === id) {
          slot = i
          this.set(i, thing)
        } else {
          const key = id ?? i
          let known = this.slots.get(key)
          if (known === undefined) {
            known = this.things.length
            this.slots.set(key, known)
            this.ids[known] = key
          }
          slot = known
          if (this.things[slot] !== thing) this.set(slot, thing)
        }
        this.stamps[slot] = stamp
      }
      // Whatever the view no longer gives makes room for what comes after it.
      for (let slot = 0; slot < this.things.length; slot++) {
        while (slot < this.things.length && this.stamps[slot] !== stamp) {
          const last = this.things.length - 1
          this.slots.delete(this.ids[slot]!)
          this.release(slot)
          if (slot !== last) {
            const { stride } = this.layout
            new Uint8Array(this.cpu).copyWithin(slot * stride, last * stride, (last + 1) * stride)
            this.things[slot] = this.things[last]
            this.ids[slot] = this.ids[last]!
            this.gave[slot] = this.gave[last]
            this.stamps[slot] = this.stamps[last]!
            this.slots.set(this.ids[slot]!, slot)
            this.changed.push(slot)
          }
          this.things.length = this.ids.length = this.stamps.length = last
          if (this.gave.length) this.gave.length = last
        }
      }
      this.last = things
      if (this.changed.length || was !== this.things.length) this.version++
    }
    this.upload()
  }

  /** Let go of the images a slot held. */
  private release(slot: number) {
    const given = this.gave[slot]
    if (!given) return
    for (const field of this.images) {
      const held = given[field]
      if (held !== undefined && held !== null) this.album[field]!.drop(held as Pixels)
    }
  }

  private upload() {
    const n = this.things.length
    const { stride } = this.layout
    if (this.room.fit(n * stride)) {
      if (n) this.room.write(new Uint8Array(this.cpu, 0, n * stride))
      return
    }
    if (!this.changed.length) return
    let slots = this.changed
    let sorted = true
    for (let i = 0; i < slots.length && sorted; i++) sorted = slots[i]! < n && (!i || slots[i]! > slots[i - 1]!)
    if (!sorted) slots = slots.filter(slot => slot < n).sort((a, b) => a - b)
    if (slots.length > n / 2) {
      if (n) this.room.write(new Uint8Array(this.cpu, 0, n * stride))
      return
    }
    // Rows that lie close together go up together, because one write of a few more bytes beats two writes.
    for (let i = 0; i < slots.length;) {
      let j = i
      while (j + 1 < slots.length && slots[j + 1]! - slots[j]! <= 4) j++
      this.room.write(new Uint8Array(this.cpu, slots[i]! * stride, (slots[j]! - slots[i]! + 1) * stride), slots[i]! * stride)
      i = j + 1
    }
  }

  /** The numbers of every row, for the processor's own work. */
  get buffer() {
    return this.floats
  }

  destroy() {
    for (let slot = 0; slot < this.things.length; slot++) this.release(slot)
    this.room.destroy()
    this.things = []
    this.ids = []
    this.gave = []
    this.stamps = []
    this.slots.clear()
    this.last = undefined
    this.cpu = new ArrayBuffer(0)
    this.floats = new Float32Array(0)
    this.words = new Uint32Array(0)
    void this.store
  }
}

const idOf = (thing: unknown): string | number | undefined => {
  if (thing === null || typeof thing !== "object") return undefined
  const id = (thing as { readonly id?: unknown }).id
  return typeof id === "string" || typeof id === "number" ? id : undefined
}
