import type { MeshData } from "./types.js"
import { cast, type ImageNode, type ListNode } from "./declare.js"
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

/** The rows of a list on the card, one for each thing that the view gives. When one goes, the last one takes its place. */
export class Rows {
  /** The picture in which a row last became another. */
  changed = 0
  readonly room: Room
  /** The numbers of all rows, as they are on the card. */
  floats = new Float32Array(0)
  readonly albums: ReadonlyMap<string, Album>
  private words = new Uint32Array(0)
  /** Its fields with something that is not a number. */
  private readonly things: readonly string[]
  private readonly wide: number
  private readonly fresh: Float32Array
  private readonly freshWords: Uint32Array
  private readonly rows: Row[] = []
  private readonly named = new Map<Id, number>()
  private readonly placed = new Map<number, number>()
  /** Rows that are not on the card yet. */
  private readonly waiting: number[] = []
  private round = 0
  private last: readonly unknown[] | null | undefined

  constructor(store: Store, private readonly list: ListNode) {
    const what = `The list ${JSON.stringify(list.name)}`, { layout, fields } = list
    this.room = new Room(store, what, usage.rows)
    this.wide = layout.stride / 4
    this.things = Object.entries(fields).filter(([, field]) => typeof field === "object").map(([name]) => name)
    this.fresh = new Float32Array(this.wide)
    this.freshWords = new Uint32Array(this.fresh.buffer)
    this.albums = new Map(Object.entries(cast<Record<string, ImageNode | string>>(fields)).flatMap(([name, field]) =>
      typeof field === "object" && field.kind === "image"
        ? [[name, new Album(store, `The image ${JSON.stringify(name)} of ${JSON.stringify(list.name)}`, field.size!, field.options)]] : []))
  }

  get count() { return this.rows.length }
  mesh(row: number, field: string) { return cast<MeshData | null>(this.rows[row]!.gives![field]) }

  give(things: readonly unknown[] | null, now: number) {
    if (things !== this.last || !things) this.sort(things ?? [], now)
    this.last = things
    this.send()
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
    const { list: { layout, from }, wide, fresh, freshWords, things } = this
    const gives = thing instanceof NodeRow ? thing.gives : cast<Values>(from(cast(thing))), start = at * wide
    if (this.floats.length < start + wide) this.resize(Math.max(start + wide, this.floats.length * 2))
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
    const { words } = this
    let other = !row
    for (let i = 0; i < wide; i++) {
      if (words[start + i] === freshWords[i]) continue
      words[start + i] = freshWords[i]!
      other = true
    }
    if (other) this.waiting.push(at)
    if (other || things.some(name => row!.gives![name] !== gives[name])) this.changed = now
    return things.length ? gives : undefined
  }

  private remove(at: number, now: number) {
    const { rows, wide } = this, row = rows[at]!, last = rows.pop()!
    for (const [name, album] of this.albums) album.drop(cast(row.gives![name]))
    if (row.id === undefined) this.placed.delete(row.place)
    else this.named.delete(row.id)
    if (row !== last) {
      rows[at] = last
      if (last.id === undefined) this.placed.set(last.place, at)
      else this.named.set(last.id, at)
      this.words.copyWithin(at * wide, rows.length * wide, (rows.length + 1) * wide)
      this.waiting.push(at)
    }
    this.changed = now
  }

  private resize(numbers: number) {
    const words = new Uint32Array(numbers)
    words.set(this.words.subarray(0, Math.min(numbers, this.words.length)))
    this.words = words
    this.floats = new Float32Array(words.buffer)
  }

  /** What has changed goes to the card. Rows that are close together go in one piece. */
  private send() {
    const { room, wide, count } = this, waiting = this.waiting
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

  rest() {
    if (this.room.rest()) {
      this.resize(this.count * this.wide)
      this.room.write(this.words)
    }
    for (const album of this.albums.values()) album.rest()
  }
  destroy() {
    this.room.destroy()
    for (const album of this.albums.values()) album.destroy()
  }
}

function idOf(thing: unknown) {
  const id = typeof thing === "object" && thing !== null && "id" in thing ? thing.id : undefined
  return typeof id === "string" || typeof id === "number" ? id : undefined
}
