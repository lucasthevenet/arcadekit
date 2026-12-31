/**
 * Parts of a match that go to a machine ahead of what names them, such as the triangles of a mesh: in small packets, the
 * nearest part first.
 *
 * A part is a name and its bytes, and nothing here knows what they are. The same name always stands for the same bytes. A
 * packet says how many bytes come behind it, and has pieces of parts. Each piece goes on where the last one of its name ended.
 */
import { Reader, Writer } from "../internal/kernel/bytes.js"
import { byText } from "../internal/kernel/records.js"

export interface Part {
  readonly name: string
  readonly bytes: Uint8Array
}

/** A part that a machine may lack. */
export interface Due extends Part {
  /** How far it is from the players of that machine. `Infinity` for one that is nowhere. */
  readonly away: number
}

/** The first byte of each packet of parts, by which a machine tells them from what else comes as bytes. */
const mark = 128
export const isParts = (packet: Uint8Array) => packet[0] === mark

/** How many bytes of parts a packet has at most, and how many pieces, because a part can be tiny. */
const packetBytes = 16_384, packetPieces = 256
/** How many bytes may be on their way at once. */
const windowBytes = 262_144
/** The same for a link that has yet to show how fast it is, and the least that is worth a packet there. */
const firstBytes = 4096, leastBytes = 512
/** With no more bytes than this to go, it is time to look at the match again. */
const lastBytes = 65_536

/**
 * How much may be on its way on a link that has the ticks of a match too. They all wait in one line, so it is no more than
 * the link delivers in its shortest round trip and a twentieth of a second. While nothing stands in the line, the link may
 * be faster than it has shown, so it gets a third of a trip more. After a pause not all of that goes at once, because it
 * would stand in the line together. All times are in seconds.
 */
class Pace {
  private rate = 0
  /** The shortest round trip, and the last one. */
  private trip = Infinity
  private lately = Infinity
  /** When there was nothing to send. */
  private idle = 0
  /** When so many bytes had been sent, and when so many had come. */
  private readonly sent: { readonly at: number; readonly bytes: number }[] = []
  private readonly came: { readonly at: number; readonly bytes: number }[] = []
  window(at: number) {
    const { rate, trip, lately } = this
    if (trip === Infinity) return firstBytes
    const more = lately - trip < 0.02 ? trip / 3 : 0
    return Math.min(windowBytes, Math.max(firstBytes, rate * (Math.min(trip, at - this.idle) + 0.05 + more)))
  }
  pause(at: number) { this.idle = at }
  /** So many bytes had been sent before this packet, of which so many had come, and with it there are this many. */
  send(at: number, bytes: number, before: number, got: number) {
    // Nothing was on its way, so the time until now says nothing about the link.
    if (before === got) this.came.splice(0, Infinity, { at, bytes: got })
    this.sent.push({ at, bytes })
  }
  hear(at: number, bytes: number) {
    const { sent, came } = this
    came.push({ at, bytes })
    while (came.length > 2 && came[1]!.at < at - 0.5) came.shift()
    this.rate = (bytes - came[0]!.bytes) / Math.max(1 / 60, at - came[0]!.at)
    while (sent.length > 0 && sent[0]!.bytes <= bytes) this.lately = at - sent.shift()!.at
    this.trip = Math.min(this.trip, this.lately)
  }
}

/** The end that has the parts. It never sends the same piece twice, unless the other end was told to forget it. */
export class Sending {
  /** The parts that are not sent whole, in the order in which they go. */
  private due: readonly Due[] = []
  /** What the other end has. */
  private holds: Set<string>
  /** How much has been sent of each part that is not sent whole. */
  private readonly sent = new Map<string, number>()
  private readonly pace: Pace | undefined
  private out = 0
  private got = 0
  private quiet = 0
  /** How many bytes the last packet said come behind it. */
  private said = 0
  /** How many bytes the other end got since it was told to forget. */
  size = 0
  /** `holds` names what the machine has already. With a `clock` in seconds, the parts leave room for what else the link has. */
  constructor(holds: Iterable<string>, private readonly clock?: () => number) {
    this.holds = new Set(holds)
    this.pace = clock && new Pace()
  }

  /** Whether the machine has this part, or will have it before anything that is sent from now on. */
  has(name: string) { return this.holds.has(name) }
  /** The machine has these too, wherever it got them. `size` is how many bytes they take there. */
  add(names: Iterable<string>, size = 0) {
    for (const name of names) this.holds.add(name)
    this.size += size
  }
  /** The machine forgets all but these. */
  keep(names: Iterable<string>) {
    this.holds = new Set(names)
    this.sent.clear()
    this.size = 0
  }
  /** Whether a part that the machine still needs has gone out in half. */
  get amid() { return this.due.some(({ name }) => this.sent.has(name)) }

  private get left() {
    return this.due.reduce((left, { name, bytes }) => left + bytes.length - (this.sent.get(name) ?? 0), 0)
  }
  /** Whether so little is unsent and on its way that the start can follow, if the match needs nothing else by now. */
  get near() { return this.left + this.out - this.got <= lastBytes }

  /** Send these from now on, as far as the machine lacks them, and nothing that was asked for before. */
  want(parts: readonly Due[]) {
    this.due = parts.filter(({ name }) => !this.holds.has(name))
      .sort((a, b) => a.away === b.away ? byText(a.name, b.name) : a.away - b.away)
  }

  /** The packets that may go now. */
  packets(): readonly Uint8Array[] {
    const packets: Uint8Array[] = [], { pace } = this, now = this.clock?.() ?? 0
    if (this.due.length === 0) pace?.pause(now)
    const window = pace?.window(now) ?? windowBytes
    while (this.due.length > 0) {
      // On a shared link one packet as large as the window would leave nothing to do until its answer comes.
      const full = pace ? Math.min(packetBytes, Math.max(leastBytes, Math.floor(window / 4))) : packetBytes
      const most = Math.min(full, this.left), room = Math.min(most, Math.floor(window) - this.out + this.got)
      // A packet that is not full while there is more would only cost a header. A slow link takes small ones all the same.
      if (room < (pace ? Math.min(leastBytes, most) : most)) break
      const { out, got } = this
      packets.push(this.packet(room))
      pace?.send(now, this.out, out, got)
    }
    // Nothing comes behind the last one any more, when the match has no use for the rest.
    if (this.due.length === 0 && this.said > 0) packets.push(this.packet(0))
    return packets
  }
  private packet(size: number) {
    const pieces: { readonly name: string; readonly total: number; readonly at: number; readonly bytes: Uint8Array }[] = []
    for (let room = size; pieces.length < packetPieces;) {
      const [first] = this.due
      if (!first) break
      const { name, bytes } = first, at = this.sent.get(name) ?? 0, piece = bytes.subarray(at, at + room)
      if (room === 0 && bytes.length > 0) break
      pieces.push({ name, total: bytes.length, at, bytes: piece })
      room -= piece.length
      this.out += piece.length
      this.size += piece.length
      this.sent.set(name, at + piece.length)
      if (at + piece.length < bytes.length) continue
      this.sent.delete(name)
      this.holds.add(name)
      this.due = this.due.slice(1)
    }
    const to = new Writer(new Map())
    to.byte(mark)
    to.whole(this.said = this.left)
    to.list(pieces, ({ name, total, at, bytes }) => {
      to.text(name)
      to.whole(total)
      to.whole(at)
      to.raw(bytes)
    })
    return to.done()
  }

  /** The machine says how many bytes have come so far. It can say so in another order, so the most counts. */
  hear(got: number) {
    if (got > this.out) throw new RangeError("Nobody has more than was sent")
    if (got <= this.got) return
    this.got = got
    this.quiet = 0
    this.pace?.hear(this.clock!(), got)
  }
  /** Another beat has gone by. Says for how many the machine has taken nothing of what is on its way. */
  waited() {
    return this.quiet = this.out > this.got ? this.quiet + 1 : 0
  }
}

/** The end that lacks the parts. */
export class Taking {
  /** The parts that have come in half. */
  private readonly open = new Map<string, { readonly total: number; at: number; readonly pieces: Uint8Array[] }>()
  private got = 0

  /** The room said to forget what is not in use, and begins anew with each part that has come in half. */
  forget() { this.open.clear() }
  /** Take a packet. It answers with how many bytes have come, how many there are in all by now, and the parts that are whole with it. */
  take(packet: Uint8Array): { readonly got: number; readonly of: number; readonly whole: readonly Part[] } {
    const from = new Reader(packet, []), whole: Part[] = []
    if (from.byte() !== mark) throw new TypeError("This packet is damaged")
    const left = from.whole()
    from.many(() => {
      const name = from.text(), total = from.whole(), at = from.whole(), bytes = from.raw()
      const part = this.open.get(name) ?? { total, at: 0, pieces: [] }
      if (part.total !== total || part.at !== at || at + bytes.length > total) throw new TypeError(`A piece of ${name} is missing`)
      this.open.set(name, part)
      part.pieces.push(bytes)
      part.at += bytes.length
      this.got += bytes.length
      if (part.at < total) return
      this.open.delete(name)
      whole.push({ name, bytes: joined(part.pieces, total) })
    })
    from.end()
    return { got: this.got, of: this.got + left, whole }
  }
}

function joined(pieces: readonly Uint8Array[], total: number) {
  const all = new Uint8Array(total)
  let at = 0
  for (const piece of pieces) {
    all.set(piece, at)
    at += piece.length
  }
  return all
}
