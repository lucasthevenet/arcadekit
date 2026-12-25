import type { MadeNode, NumberNode } from "./declare.js"
import { Room, type Store, usage } from "./memory.js"
import type { Making } from "./plan.js"
import type { RowSet } from "./rows.js"
import { Group, type Link, type Made, newest } from "./sets.js"
import { type Binds, dispatch } from "./wgsl.js"

/** A buffer of rows, and how many of them are not all 0. */
interface Side { readonly room: Room; filled: number }

/** Rows that a shader makes, on the card. Nobody else knows what is in them. */
export class MadeRows implements RowSet {
  /** The picture in which they were last made, and the one in which what they were in the picture before last changed. */
  changed = -1
  caught = -1
  count = 0
  /** Once somebody reads what they were before there are two, which swap when the rows are made again. */
  private readonly sides: Side[]
  private fresh = false

  constructor(private readonly store: Store, private readonly node: MadeNode) { this.sides = [this.side()] }

  private side(): Side {
    return { room: new Room(this.store, `The buffer of the rows ${JSON.stringify(this.node.name)}`, usage.made), filled: 0 }
  }
  keep() { if (this.sides.length < 2) this.sides.push(this.side()) }
  get buffer() { return this.sides[0]!.room.buffer }
  /** Rows that were not made again are what they were. */
  get past() { return this.sides[this.fresh ? 1 : 0]!.room.buffer }

  /** Get ready for so many, which are made in this picture. */
  begin(count: number, now: number) {
    const { sides, store, node: { layout: { stride } } } = this
    sides.reverse()
    const side = sides[0]!
    if (side.room.fit(Math.max(count, 1) * stride)) side.filled = 0
    // Rows that are gone leave nothing behind, or there would be something in them when there are more again.
    else if (side.filled > count) store.encoder.clearBuffer(side.room.buffer, count * stride, (side.filled - count) * stride)
    side.filled = count
    this.count = count
    this.changed = this.caught = now
    this.fresh = true
  }
  /** In this picture they stay as they are. */
  stay(now: number) {
    if (this.fresh) this.caught = now
    this.fresh = false
  }

  rest() {
    const { store, node: { layout: { stride } }, count, fresh } = this
    for (const [i, side] of this.sides.entries()) {
      // Nobody reads the other side any more once the rows stand still.
      const still = i && !fresh ? 0 : side.filled, before = side.room.rest(Math.max(still, count) * stride)
      if (!before) continue
      if (still) store.encoder.copyBufferToBuffer(before, 0, side.room.buffer, 0, still * stride)
      side.filled = still
    }
  }
  destroy() { for (const { room } of this.sides) room.destroy() }
}

/** The shader of such rows in one picture. */
export class Maker {
  private readonly links: readonly Link[]
  private readonly group: Group
  /** They go on from what they were, so they are other rows in every picture. */
  private readonly always: boolean
  private due = false

  constructor(
    store: Store, private readonly rows: MadeRows, private readonly making: Making, private readonly made: Made<GPUComputePipeline>,
    links: (binds: Binds, own: Link["resource"]) => readonly Link[], private readonly valueOf: (number: NumberNode) => number
  ) {
    this.links = links(making.binds, () => rows.buffer)
    this.group = new Group(store, made.layout, this.links)
    this.always = Array.from(making.binds.all.values()).some(({ place }) => place.of === "past rows")
  }

  prepare(now: number) {
    const { rows, making: { rows: { many } } } = this
    this.due = this.always || newest(this.links) > rows.changed
    if (this.due) rows.begin(typeof many === "number" ? many : this.valueOf(many), now)
    else rows.stay(now)
  }
  get works() { return this.due && this.rows.count > 0 }
  dispatch(pass: GPUComputePassEncoder) {
    pass.setPipeline(this.made.pipeline)
    pass.setBindGroup(0, this.group.get())
    dispatch(pass, this.rows.count)
  }
}
