import type { Kind, TableData } from "./types.js"
import type { TableField, TableNode } from "./declare.js"
import { isWhole, kinds } from "./kinds.js"
import { Room, type Store, usage } from "./memory.js"

type Numbers = TableData[string]

/** How many rows a table has, which is the same for each of its fields. */
export function countOf({ fields }: TableField, table: string, data: TableData | null) {
  let count = 0, first: string | undefined
  for (const [name, kind] of Object.entries(data ? fields : {})) {
    const what = `The field ${JSON.stringify(name)} of the table ${JSON.stringify(table)}`, { numbers } = kinds[kind], array = data![name]
    if (!array) throw new TypeError(`${what} is missing`)
    const rows = array.length / numbers
    if (!Number.isInteger(rows)) throw new TypeError(`${what} has ${array.length} numbers, and each row needs ${numbers}`)
    if (first !== undefined && rows !== count) {
      throw new TypeError(`${what} has ${rows} rows, and ${JSON.stringify(first)} has ${count}`)
    }
    first ??= name
    count = rows
  }
  return count
}

/** The numbers of a field as the card reads them. */
function forCard(kind: Kind, from: Numbers): Numbers {
  if (kind === "color") {
    const floats = new Float32Array(from.length * 3), words = new Uint32Array(floats.buffer)
    from.forEach((color, i) => kinds.color.write(floats, words, i * 3, color))
    return floats
  }
  if (isWhole(kind)) return from instanceof Float32Array ? Uint32Array.from(from) : from
  return from instanceof Float32Array ? from : Float32Array.from(from)
}

/** What the view gave for a table, in one buffer: all of the first field, then all of the second. */
class Sheet {
  readonly room: Room
  private data: TableData | null = null
  private count = 0
  private readonly wide: number

  constructor(store: Store, private readonly table: TableNode) {
    this.room = new Room(store, `The table ${JSON.stringify(table.name)}`, usage.rows)
    this.wide = table.layout.cells.reduce((sum, cell) => sum + cell.size, 0)
  }
  /** Whether that is something else than before. An array that is the same stays where it is. */
  take(data: TableData | null) {
    const { table, room, wide } = this, before = this.data, count = countOf(table, table.name, data)
    const all = room.fit(Math.max(count, 1) * wide * 4) || count !== this.count
    this.data = data
    this.count = count
    return this.write(name => all || data![name] !== before?.[name]) || all
  }
  private write(other: (name: string) => boolean) {
    const { table: { layout: { cells } }, data, count, room } = this
    let start = 0, wrote = false
    for (const { name, kind, size } of data && count ? cells : []) {
      if (other(name)) {
        room.write(forCard(kind, data![name]!), 0, count * size, start)
        wrote = true
      }
      start += count * size
    }
    return wrote
  }
  rest() { if (this.room.rest()) this.write(() => true) }
}

/** The numbers of a table on the card. */
export class Table {
  /** The picture in which it last became another, and the one in which what it was in the picture before did. */
  changed = 0
  caught = 0
  private readonly sheet: Sheet
  private was: Sheet | undefined
  private last: TableData | null | undefined

  constructor(private readonly store: Store, private readonly table: TableNode) { this.sheet = new Sheet(store, table) }

  get buffer() { return this.sheet.room.buffer }
  /** What it was in the last picture. */
  get past() { return this.was!.room.buffer }
  /** Before the first picture: somebody reads that. */
  keep() { this.was ??= new Sheet(this.store, this.table) }

  give(data: TableData | null, now: number) {
    // What the first picture shows has not moved.
    if (this.was?.take(this.last === undefined ? data : this.last)) this.caught = now
    this.last = data
    if (this.sheet.take(data)) this.changed = now
  }
  rest() {
    this.sheet.rest()
    this.was?.rest()
  }
  destroy() {
    this.sheet.room.destroy()
    this.was?.room.destroy()
  }
}
