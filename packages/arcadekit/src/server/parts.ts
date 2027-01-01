/**
 * Parts of a match that go to a machine beside what names them, such as the triangles of a mesh: in small packets, the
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

/** The first byte of each packet of parts. */
const mark = 128

/** How many bytes of parts a packet has at most, and how many pieces, because a part can be tiny. */
const packetBytes = 16_384, packetPieces = 256
/** How many bytes may be on their way at once. */
const windowBytes = 262_144
/** With no more bytes than this to go, it is time to look at the match again. */
const lastBytes = 65_536

/** The end that has the parts. It never sends the same piece twice. */
export class Sending {
  /** The parts that are not sent whole, in the order in which they go. */
  private due: readonly Due[] = []
  /** What the other end has. */
  private readonly holds: Set<string>
  /** How much has been sent of each part that is not sent whole. */
  private readonly sent = new Map<string, number>()
  private out = 0
  private got = 0
  private quiet = 0
  /** How many bytes the last packet said come behind it. */
  private said = 0
  /** `holds` names what the machine has already. */
  constructor(holds: Iterable<string>) { this.holds = new Set(holds) }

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
    const packets: Uint8Array[] = []
    while (this.due.length > 0) {
      const size = Math.min(packetBytes, this.left)
      // A packet that is not full while there is more would only cost a header.
      if (size > windowBytes - this.out + this.got) break
      packets.push(this.packet(size))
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
      this.sent.set(name, at + piece.length)
      if (at + piece.length < bytes.length) continue
      this.sent.delete(name)
      this.holds.add(name)
      this.due = this.due.slice(1)
    }
    const to = new Writer()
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

  /** Take a packet. It answers with how many bytes have come, how many there are in all by now, and the parts that are whole with it. */
  take(packet: Uint8Array): { readonly got: number; readonly of: number; readonly whole: readonly Part[] } {
    const from = new Reader(packet), whole: Part[] = []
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
