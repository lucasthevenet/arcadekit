/**
 * Values as bytes, for packets of a game with `authority: "server"`.
 *
 * What the other end has already is written as what changed of it, so a value that a rule set anew without changing it takes
 * nothing. A reference to a node is written as a place that both ends know, and never as the number it has here. One to a
 * node that the other end does not know is written as a reference to nowhere.
 *
 * Both ends keep a list of the first field names that were written. So the packets of a link are read in the order in which
 * they were written. A value that names geometry takes only the names. The numbers come by themselves, and can be later.
 */
import { equipped, Geometry, isWhole, key, listsTiles, type Tiles } from "../geometry.js"
import { nodeIn } from "../node/part.js"
import { unseen } from "../node/known.js"

const Tag = {
  null: 0, true: 1, false: 2, undefined: 3, whole: 4, minus: 5, float: 6, double: 7, text: 8, list: 9, object: 10,
  ref: 11, nowhere: 12, hidden: 13,
  /** Some fields or items of a value that the other end has. */
  fields: 14, items: 15,
  /** Fields that went, that came and that changed, and a stretch of a list with another one in its place. */
  keys: 16, splice: 17,
  /** An object that names geometry. */
  geometry: 18,
  /** The tiles of a land that are others now, or that are as they were at first again. */
  tiles: 19,
  /** A reference to a node in the form that a solver takes, and one to a node that the other end does not know. */
  body: 20, nobody: 21
} as const
/** From here on a tag is a small number by itself. */
const small = 32

/** Where a node is: the unit it belongs to, and which node of that unit it is. */
export type Place = readonly [unit: number, node: number]

const encoder = new TextEncoder(), decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true })
/** Half of a pair of code units, without the other one. */
const half = /\p{Surrogate}/u
/** How many field names both ends keep. A name can come from a player, so there is no end to them otherwise. */
const most = 4096

type Fields = Readonly<Record<string, unknown>>
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null
const isPlain = (value: object) => {
  const kind: unknown = Object.getPrototypeOf(value)
  return kind === Object.prototype || kind === null
}

/** Whether two values are written as the same bytes. */
export function equal(a: unknown, b: unknown): boolean {
  if (a === b || a !== a && b !== b) return true
  if (!isObject(a) || !isObject(b) || a === unseen || b === unseen || Array.isArray(a) !== Array.isArray(b)) return false
  const names = Object.keys(a), others = Object.keys(b)
  return names.length === others.length &&
    names.every((name, i) => name === others[i] && equal((a as Fields)[name], (b as Fields)[name]))
}

export class Writer {
  private bytes = new Uint8Array(512)
  private view = new DataView(this.bytes.buffer)
  private at = 0
  /** Whether something was written that means something only on one link: a name from its list, or the place of a node. */
  private bound = false
  /** Says where a node is that the other end knows. */
  place: (id: number) => Place | undefined = () => undefined
  constructor(private readonly names: Map<string, number>) {}

  /** What `write` writes, when it is the same on every link. */
  static alike(write: (to: Writer) => void): Uint8Array | undefined {
    spare.at = 0
    spare.bound = false
    spare.names.clear()
    write(spare)
    return spare.bound ? undefined : spare.done()
  }
  /** Bytes that were written before. */
  copy(bytes: Uint8Array) {
    const { length } = bytes
    this.room(length)
    // Most are so short that it takes longer to ask for a copy than to make one.
    if (length > 48) this.bytes.set(bytes, this.at)
    else for (let i = 0; i < length; i++) this.bytes[this.at + i] = bytes[i]!
    this.at += length
  }

  private room(count: number) {
    if (this.at + count <= this.bytes.length) return
    const more = new Uint8Array(Math.max(this.bytes.length * 2, this.at + count))
    more.set(this.bytes)
    this.bytes = more
    this.view = new DataView(more.buffer)
  }
  byte(value: number) {
    this.room(1)
    this.bytes[this.at++] = value
  }
  /** A whole number from 0 on. Small ones take one byte. */
  whole(value: number) {
    this.room(8)
    let left = value
    while (left >= 128) {
      this.bytes[this.at++] = left % 128 + 128
      left = Math.floor(left / 128)
    }
    this.bytes[this.at++] = left
  }
  double(value: number) {
    this.room(8)
    this.view.setFloat64(this.at, value)
    this.at += 8
  }
  text(value: string) {
    // Half of a pair is no letter, so UTF-8 would make another text of it. Such a text goes as the numbers that it is.
    const whole = !half.test(value), bytes = whole ? encoder.encode(value)
      : Uint8Array.from({ length: value.length * 2 }, (_, i) => value.charCodeAt(i >> 1) >> i % 2 * 8 & 255)
    // The length is in front, and most texts are short, so it is written once the bytes are there.
    this.whole(bytes.length * 2 + Number(!whole))
    this.room(bytes.length)
    this.bytes.set(bytes, this.at)
    this.at += bytes.length
  }
  /** Bytes as they are, with how many there are in front. */
  raw(bytes: Uint8Array) {
    this.whole(bytes.length)
    this.copy(bytes)
  }
  /** How many there are, and each of them. */
  list<A>(all: readonly A[], write: (one: A, i: number) => void) {
    this.whole(all.length)
    all.forEach(write)
  }
  private name(value: string) {
    const known = this.names.get(value)
    this.bound = true
    this.whole(known ?? 0)
    if (known !== undefined) return
    if (this.names.size < most) this.names.set(value, this.names.size + 1)
    this.text(value)
  }
  private number(value: number) {
    const whole = Number.isSafeInteger(value) && !Object.is(value, -0), size = Math.abs(value)
    if (whole && value >= 0 && value < 256 - small) this.byte(small + value)
    else if (whole && size < 2 ** 49) {
      this.byte(value < 0 ? Tag.minus : Tag.whole)
      this.whole(size)
    } else if (Object.is(Math.fround(value), value)) {
      this.byte(Tag.float)
      this.room(4)
      this.view.setFloat32(this.at, value)
      this.at += 4
    } else {
      this.byte(Tag.double)
      this.double(value)
    }
  }

  value(value: unknown): void {
    switch (typeof value) {
      case "number": return this.number(value)
      case "boolean": return this.byte(value ? Tag.true : Tag.false)
      case "undefined": return this.byte(Tag.undefined)
      case "string":
        this.byte(Tag.text)
        return this.text(value)
      case "object":
        if (value === null) return this.byte(Tag.null)
        if (value === unseen) return this.byte(Tag.hidden)
        if (Array.isArray(value)) {
          this.byte(Tag.list)
          this.whole(value.length)
          for (const one of value) this.value(one)
          return
        }
        const node = nodeIn(value)
        if (node !== undefined) {
          const place = this.place(node), [known, unknown] = "node" in value ? [Tag.ref, Tag.nowhere] : [Tag.body, Tag.nobody]
          this.bound = true
          this.byte(place ? known : unknown)
          if (place) this.spot(place)
          return
        }
        if (!isPlain(value)) break
        const fields = Object.entries(value)
        this.byte(isWhole(value) ? Tag.geometry : Tag.object)
        this.whole(fields.length)
        for (const [name, one] of fields) {
          this.name(name)
          this.value(one)
        }
        return
    }
    throw new TypeError("JSON does not hold this value. Give what says it a `schema`")
  }
  spot([unit, node]: Place) {
    this.whole(unit)
    this.whole(node)
  }

  /** What makes the one value of the other. They are not {@link equal}. */
  change(was: unknown, now: unknown): void {
    if (!isObject(was) || !isObject(now) || was === unseen || now === unseen || nodeIn(was) !== undefined || nodeIn(now) !== undefined) return this.value(now)
    if (Array.isArray(was) && Array.isArray(now)) return this.items(was, now)
    if (listsTiles(was) && listsTiles(now) && was.from === now.from) return this.tiles(was, now)
    if (Array.isArray(was) || Array.isArray(now) || !isPlain(now) || isWhole(now)) return this.value(now)
    const before = was as Fields, after = now as Fields, names = Object.keys(before), next = Object.keys(after)
    const stay = names.filter(name => Object.hasOwn(after, name)), came = next.slice(stay.length)
    // The fields keep their order, and new ones are behind them. A value with another order is another value.
    if (stay.length === 0 || stay.some((name, i) => name !== next[i])) return this.value(now)
    const changed = names.flatMap((name, i) => Object.hasOwn(after, name) && !equal(before[name], after[name]) ? [i] : [])
    if (stay.length === names.length && came.length === 0) this.byte(Tag.fields)
    else {
      this.byte(Tag.keys)
      const gone = names.flatMap((name, i) => Object.hasOwn(after, name) ? [] : [i])
      this.whole(gone.length)
      for (const i of gone) this.whole(i)
      this.whole(came.length)
      for (const name of came) {
        this.name(name)
        this.value(after[name])
      }
    }
    this.whole(changed.length)
    for (const i of changed) {
      this.whole(i)
      this.change(before[names[i]!], after[names[i]!])
    }
  }
  private tiles(was: Tiles, now: Tiles) {
    const before = new Map(was.at.map((i, n) => [i, was[key][n]])), after = new Set(now.at)
    this.byte(Tag.tiles)
    this.list(was.at.filter(i => !after.has(i)), i => this.whole(i))
    this.list(now.at.flatMap((i, n) => before.get(i) === now[key][n] ? [] : [[i, now[key][n]!] as const]), ([i, name]) => {
      this.whole(i)
      this.text(name)
    })
  }
  private items(was: readonly unknown[], now: readonly unknown[]) {
    if (was.length === now.length) {
      const changed = now.flatMap((one, i) => equal(was[i], one) ? [] : [i])
      if (changed.length === now.length && !now.some(isObject)) return this.value(now)
      this.byte(Tag.items)
      this.whole(changed.length)
      for (const i of changed) {
        this.whole(i)
        this.change(was[i], now[i])
      }
      return
    }
    const most = Math.min(was.length, now.length)
    let front = 0, back = 0
    while (front < most && equal(was[front], now[front])) front++
    while (back < most - front && equal(was[was.length - 1 - back], now[now.length - 1 - back])) back++
    if (front + back === 0) return this.value(now)
    this.byte(Tag.splice)
    this.whole(front)
    this.whole(was.length - front - back)
    this.whole(now.length - front - back)
    for (const one of now.slice(front, now.length - back)) this.value(one)
  }

  done(): Uint8Array {
    return this.bytes.slice(0, this.at)
  }
}

/** What {@link Writer.alike} writes to, so that a small change does not take a buffer of its own. */
const spare = new Writer(new Map())

const damaged = () => new TypeError("This packet is damaged")

export class Reader {
  private at = 0
  private readonly view: DataView
  /** Gives the number that a node has here. */
  id: (place: Place) => number = () => { throw damaged() }
  /** `find` gives the geometry with a name, without content when this end does not have it. */
  constructor(
    private readonly bytes: Uint8Array, private readonly names: string[], private readonly find: (name: string) => Geometry = name => new Geometry(name)
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  /** Go on behind this many bytes, and say where they begin. */
  private take(count: number) {
    const { at } = this
    if (at + count > this.bytes.length) throw damaged()
    this.at += count
    return at
  }
  byte() {
    return this.bytes[this.take(1)]!
  }
  whole() {
    let value = 0
    for (let by = 1; by < 2 ** 56; by *= 128) {
      const byte = this.byte()
      value += byte % 128 * by
      if (byte < 128) return value
    }
    throw damaged()
  }
  double() {
    return this.view.getFloat64(this.take(8))
  }
  text() {
    const both = this.whole(), size = Math.floor(both / 2), from = this.take(size), bytes = this.bytes.subarray(from, from + size)
    if (both % 2 === 0) return decoder.decode(bytes)
    let text = ""
    for (let i = 0; i + 1 < size; i += 2) text += String.fromCharCode(bytes[i]! + bytes[i + 1]! * 256)
    return text
  }
  raw() {
    const size = this.whole(), from = this.take(size)
    return this.bytes.subarray(from, from + size)
  }
  private name() {
    const known = this.whole()
    if (known > 0) {
      const name = this.names[known - 1]
      if (name === undefined) throw damaged()
      return name
    }
    const name = this.text()
    if (this.names.length < most) this.names.push(name)
    return name
  }
  spot(): Place {
    return [this.whole(), this.whole()]
  }
  /** So many things. Each takes a byte at least, so a damaged number of them ends here and not in a full memory. */
  many<A>(read: (i: number) => A): A[] {
    const count = this.whole()
    if (count > this.bytes.length - this.at) throw damaged()
    return Array.from({ length: count }, (_, i) => read(i))
  }

  /** A value, or what became of the one that this end has. */
  value(was?: unknown): unknown {
    const tag = this.byte()
    if (tag >= small) return tag - small
    switch (tag) {
      case Tag.null: return null
      case Tag.true: return true
      case Tag.false: return false
      case Tag.undefined: return undefined
      case Tag.whole: return this.whole()
      case Tag.minus: return -this.whole()
      case Tag.float: return this.view.getFloat32(this.take(4))
      case Tag.double: return this.double()
      case Tag.text: return this.text()
      case Tag.list: return this.many(() => this.value())
      case Tag.object: return this.object()
      case Tag.geometry: return equipped(this.object(), this.find)
      case Tag.ref: return { node: this.id(this.spot()) }
      case Tag.nowhere: return { node: 0 }
      case Tag.body: return { index: this.id(this.spot()), generation: 1 }
      case Tag.nobody: return { index: 0, generation: 1 }
      case Tag.hidden: return unseen
      case Tag.fields: return this.fields(was, new Set(), [])
      case Tag.keys: return this.fields(was, new Set(this.many(() => this.whole())), this.many(() => [this.name(), this.value()] as const))
      case Tag.items: {
        if (!Array.isArray(was)) throw damaged()
        const now = [...was]
        this.many(() => {
          const i = this.whole()
          if (i >= was.length) throw damaged()
          now[i] = this.value(was[i])
        })
        return now
      }
      case Tag.splice: {
        const front = this.whole(), gone = this.whole()
        if (!Array.isArray(was) || front + gone > was.length) throw damaged()
        return [...was.slice(0, front), ...this.many(() => this.value()), ...was.slice(front + gone)]
      }
      case Tag.tiles: {
        if (!isObject(was) || !listsTiles(was)) throw damaged()
        const { from } = was, tiles = new Map(was.at.map((i, n) => [i, was[key][n]!]))
        this.many(() => { tiles.delete(this.whole()) })
        this.many(() => { tiles.set(this.whole(), this.text()) })
        const at = [...tiles.keys()].sort((a, b) => a - b)
        return equipped({ from, at, [key]: at.map(i => tiles.get(i)!) }, this.find)
      }
      default: throw damaged()
    }
  }
  private object() {
    return Object.fromEntries(this.many(() => [this.name(), this.value()] as const))
  }
  private fields(was: unknown, gone: ReadonlySet<number>, came: readonly (readonly [string, unknown])[]) {
    if (!isObject(was) || Array.isArray(was)) throw damaged()
    const before = Object.entries(was)
    this.many(() => {
      const i = this.whole(), field = before[i]
      if (!field) throw damaged()
      before[i] = [field[0], this.value(field[1])]
    })
    return Object.fromEntries([...before.filter((_, i) => !gone.has(i)), ...came])
  }

  /** Nothing is left over in a packet that was read as it was written. */
  end() {
    if (this.at !== this.bytes.length) throw damaged()
  }
}
