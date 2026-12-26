import type { MeshData } from "./types.js"
import { besides, cast, type ImageNode, type ListNode } from "./declare.js"
import { pack, present, type Values } from "./kinds.js"
import { NodeRow } from "./nodes.js"
import { Album, Room, type Store, usage } from "./memory.js"

type Id = string | number
interface Row {
  thing: unknown
  /** What it is known by: the `id` of the thing, or else its place in the list. */
  readonly id: Id | undefined
  readonly place: number
  /** What `from` has made of it, if meshes or images are in it. */
  gives: Values | undefined
  /** The last round in which the view gave it. */
  round: number
}

/** Rows on the card, wherever they come from. */
export interface RowSet {
  readonly count: number
  /** The picture in which a row last became another, and the one in which what it was in the picture before did. */
  readonly changed: number
  readonly caught: number
  readonly buffer: GPUBuffer
  /** The rows as they were in the last picture, each where it is now. */
  readonly past: GPUBuffer
  /** Before the first picture: somebody reads that. */
  readonly keep: () => void
}

/** The numbers of rows, here and on the card. */
class Sheet {
  readonly room: Room
  floats = new Float32Array(0)
  words = new Uint32Array(0)
  /** Rows that are not on the card yet. */
  readonly waiting: number[] = []

  constructor(store: Store, what: string, private readonly wide: number) { this.room = new Room(store, what, usage.rows) }

  fit(row: number) {
    const numbers = (row + 1) * this.wide
    if (this.words.length < numbers) this.resize(Math.max(numbers, this.words.length * 2))
  }
  private resize(numbers: number) {
    const words = new Uint32Array(numbers)
    words.set(this.words.subarray(0, Math.min(numbers, this.words.length)))
    this.words = words
    this.floats = new Float32Array(words.buffer)
  }

  /** Whether that is something else than what was there. What a row that is gone has left behind does not count. */
  put(row: number, from: Uint32Array, fresh = false) {
    const { words, wide } = this, start = row * wide
    let other = fresh
    for (let i = 0; i < wide; i++) {
      if (words[start + i] === from[i]) continue
      words[start + i] = from[i]!
      other = true
    }
    if (other) this.waiting.push(row)
    return other
  }
  move(from: number, to: number) {
    this.words.copyWithin(to * this.wide, from * this.wide, (from + 1) * this.wide)
    this.waiting.push(to)
  }

  /** What has changed goes to the card. Rows that are close together go in one piece. */
  send(count: number) {
    const { room, wide, waiting } = this
    if (room.fit(Math.max(count, 1) * wide * 4) || waiting.length > count / 2) room.write(this.words, 0, count * wide)
    else if (waiting.length) {
      const sorted = Uint32Array.from(waiting).sort()
      for (let i = 0; i < sorted.length && sorted[i]! < count;) {
        const from = sorted[i]!
        let to = from
        while (++i < sorted.length && sorted[i]! <= to + 4 && sorted[i]! < count) to = sorted[i]!
        room.write(this.words, from * wide, (to - from + 1) * wide)
      }
    }
    waiting.length = 0
  }
  rest(count: number) {
    if (!this.room.rest()) return
    this.resize(count * this.wide)
    this.room.write(this.words)
  }
}

/** The rows of a list on the card, one for each thing that the view gives. When one goes, the last one takes its place. */
export class Rows implements RowSet {
  changed = 0
  caught = 0
  readonly albums: ReadonlyMap<string, Album>
  private readonly sheet: Sheet
  private was: Sheet | undefined
  /** A row on its way into `was`, see `pastRowsIn`. */
  private readonly before: Uint32Array
  /** Rows whose past is not what they are now. */
  private readonly late: number[] = []
  /** Its fields with something that is not a number. */
  private readonly things: readonly string[]
  private readonly wide: number
  private readonly fresh: Float32Array
  private readonly freshWords: Uint32Array
  private readonly rows: Row[] = []
  private readonly named = new Map<Id, number>()
  private readonly placed = new Map<number, number>()
  private round = 0
  private last: readonly unknown[] | null | undefined

  constructor(private readonly store: Store, private readonly list: ListNode) {
    const { layout, fields } = list
    this.wide = layout.stride / 4
    this.sheet = new Sheet(store, this.what, this.wide)
    this.things = Object.entries(fields).filter(([, field]) => typeof field === "object").map(([name]) => name)
    this.fresh = new Float32Array(this.wide)
    this.freshWords = new Uint32Array(this.fresh.buffer)
    this.before = new Uint32Array(this.wide + besides)
    this.albums = new Map(Object.entries(cast<Record<string, ImageNode | string>>(fields)).flatMap(([name, field]) =>
      typeof field === "object" && field.kind === "image"
        ? [[name, new Album(store, `The image ${JSON.stringify(name)} of ${JSON.stringify(list.name)}`, field.size!, field.options)]] : []))
  }

  private get what() { return `The list ${JSON.stringify(this.list.name)}` }
  get count() { return this.rows.length }
  get buffer() { return this.sheet.room.buffer }
  get past() { return this.was!.room.buffer }
  keep() { this.was ??= new Sheet(this.store, this.what, this.before.length) }
  /** The numbers of all rows, as they are on the card. */
  get floats() { return this.sheet.floats }
  mesh(row: number, field: string) { return cast<MeshData | null>(this.rows[row]!.gives![field]) }

  give(things: readonly unknown[] | null, now: number) {
    const { was, sheet, late } = this
    for (const at of late) if (at < this.count && this.remember(at, true)) this.caught = now
    late.length = 0
    if (things !== this.last || !things) this.sort(things ?? [], now)
    this.last = things
    sheet.send(this.count)
    was?.send(this.count)
  }

  private sort(things: readonly unknown[], now: number) {
    const round = ++this.round, { rows } = this
    for (let place = 0; place < things.length; place++) {
      const thing = things[place], known = rows[place]
      // Most things are where they were.
      const at = known && known.thing === thing && (known.id !== undefined || known.place === place) ? place : this.put(thing, place, now)
      const row = rows[at]!
      if (row.round === round) throw new TypeError(`Two things of the list ${JSON.stringify(this.list.name)} have the id ${JSON.stringify(row.id)}`)
      row.round = round
    }
    for (let at = rows.length - 1; at >= 0; at--) if (rows[at]!.round !== round) this.remove(at, now)
  }

  /** Find or make the row of a thing, and give its number. */
  private put(thing: unknown, place: number, now: number) {
    const { rows, named, placed } = this, id = idOf(thing), near = rows[place]
    const at = near && near.id === id && (id !== undefined || near.place === place) ? place
      : (id === undefined ? placed.get(place) : named.get(id)) ?? rows.length
    const row = rows[at]
    if (row?.thing === thing) return at
    try {
      const gives = this.write(at, row, thing, now)
      if (row) {
        row.thing = thing
        row.gives = gives
        return at
      }
      rows.push({ thing, id, place, gives, round: 0 })
    } catch (cause) {
      const says = cause instanceof Error ? cause.message : String(cause)
      throw new TypeError(`Row ${place} of the list ${JSON.stringify(this.list.name)}: ${says}`, { cause })
    }
    if (id === undefined) placed.set(place, at)
    else named.set(id, at)
    return at
  }

  private write(at: number, row: Row | undefined, thing: unknown, now: number) {
    const { list: { layout, from }, sheet, was, fresh, freshWords, things } = this
    const gives = thing instanceof NodeRow ? thing.gives : cast<Values>(from(cast(thing)))
    if (!row) {
      sheet.fit(at)
      was?.fit(at)
    }
    if (this.albums.size) {
      for (const { name, at, write } of layout.cells) {
        const value = present(gives, name), album = this.albums.get(name)
        if (!album) {
          write(fresh, freshWords, at, value)
          continue
        }
        freshWords[at] = album.use(cast(value))
        if (row) album.drop(cast(row.gives![name]))
      }
    } else pack(layout.cells, fresh, freshWords, gives)
    const other = sheet.put(at, freshWords, !row)
    if (was && !row) this.remember(at, false)
    if (was && other) this.late.push(at)
    if (other || things.some(name => row!.gives![name] !== gives[name])) this.changed = now
    return things.length ? gives : undefined
  }

  /** What this picture finds as the past of a row: its numbers as they still are, or that it was not there. */
  private remember(at: number, there: boolean) {
    const { before, sheet: { words }, was, wide } = this
    before.set(words.subarray(at * wide, (at + 1) * wide))
    before[wide] = there ? 1 : 0
    return was!.put(at, before, !there)
  }

  private remove(at: number, now: number) {
    const { rows, sheet, was, late } = this, row = rows[at]!, last = rows.pop()!
    for (const [name, album] of this.albums) album.drop(cast(row.gives![name]))
    if (row.id === undefined) this.placed.delete(row.place)
    else this.named.delete(row.id)
    if (row !== last) {
      rows[at] = last
      if (last.id === undefined) this.placed.set(last.place, at)
      else this.named.set(last.id, at)
      sheet.move(rows.length, at)
      if (was) {
        was.move(rows.length, at)
        late.push(at)
      }
    }
    this.changed = now
  }

  rest() {
    this.sheet.rest(this.count)
    this.was?.rest(this.count)
    for (const album of this.albums.values()) album.rest()
  }
  destroy() {
    this.sheet.room.destroy()
    this.was?.room.destroy()
    for (const album of this.albums.values()) album.destroy()
  }
}

function idOf(thing: unknown) {
  const id = typeof thing === "object" && thing !== null && "id" in thing ? thing.id : undefined
  return typeof id === "string" || typeof id === "number" ? id : undefined
}
