import { freeze } from "../internal/data.js"
import type * as Player from "../Player.js"
import { Failure, type Contract, type Limits, type Listing, type NodeOf, type Update, type View } from "./model.js"
import { type Added, attempt, bounded, codecs, limits, readFrame, retain } from "./wire.js"

export interface ReceiverOptions extends Limits {
  /** Explicitly pass null for a spectator. */
  readonly player: string | null
  readonly match?: string
}

export interface Receiver<Nodes extends readonly Contract[] = readonly Contract[]> {
  /** The newest view. A node that did not change is the same object in the next one. */
  readonly latest: View<Nodes> | undefined
  readonly receive: (packet: string) => Update
}

/** A bounded, synchronous decoder for custom transports. Return each reply to the {@link publisher}. */
export function receiver<const Nodes extends readonly Contract[]>(listing: Listing<Nodes>, options: ReceiverOptions): Receiver<Nodes> {
  type Row = NodeOf<Contract>
  type Point = { readonly view: View; readonly rows: ReadonlyMap<number, Row> }
  const { history, maxNodes, maxPacketBytes } = limits({ ...listing, ...options })
  const codec = codecs(listing.nodes)
  const { player } = options
  const points = new Map<number, Point>()
  let current: Point | undefined, stream: string | undefined
  let whose: Player.Info | null = null
  let match = options.match

  function reply(_tag: Update["_tag"], tick: number): Update {
    return { _tag, tick, reply: JSON.stringify({ _tag: _tag === "Resync" ? "Resync" : "Ack", stream, tick }) }
  }

  /** A node comes with all the fields that the viewer may know, and after the node above it. */
  function read([id, type, above, mine, fields]: Added, rows: ReadonlyMap<number, Row>): Row {
    const own = codec.get(type)
    if (!own || rows.has(id) || above !== null && (above >= id || !rows.has(above)) || mine && player === null) {
      throw new Failure({ reason: "malformed" })
    }
    return freeze({ id, type, above, mine, data: own.decode(fields, mine, true) })
  }

  function receive(packet: string): Update {
    const frame = readFrame(JSON.parse(bounded(packet, maxPacketBytes)))
    const { tick, add } = frame
    if (stream !== undefined && stream !== frame.stream) throw new Failure({ reason: "protocol" })
    if (frame._tag === "Full") {
      if (frame.name !== listing.name || frame.version !== listing.version || frame.player !== player || (frame.slot === undefined) !== (player === null) ||
          match !== undefined && frame.match !== match) {
        throw new Failure({ reason: "protocol" })
      }
    } else if (!current || frame.base >= tick) throw new Failure({ reason: "protocol" })
    if (current && tick <= current.view.tick) return reply("Stale", current.view.tick)
    if (add.length > maxNodes || frame._tag === "Delta" && Math.max(frame.put.length, frame.remove.length) > maxNodes) {
      throw new Failure({ reason: "limit" })
    }

    const base = frame._tag === "Delta" ? points.get(frame.base) : undefined
    if (frame._tag === "Delta" && !base) return reply("Resync", tick)
    const rows = new Map(base?.rows)
    if (frame._tag === "Delta") {
      for (const id of frame.remove) if (!rows.delete(id)) throw new Failure({ reason: "malformed" })
      // A node goes with all below it.
      if (frame.remove.length > 0) for (const { above } of rows.values()) {
        if (above !== null && !rows.has(above)) throw new Failure({ reason: "malformed" })
      }
      const put = new Set<number>()
      for (const [id, fields] of frame.put) {
        const row = rows.get(id)
        if (!row || put.has(id)) throw new Failure({ reason: "malformed" })
        put.add(id)
        rows.set(id, freeze({ ...row, data: { ...row.data, ...codec.get(row.type)!.decode(fields, row.mine, false) } }))
      }
    }
    for (const one of add) rows.set(one[0], read(one, rows))
    if (rows.size > maxNodes) throw new Failure({ reason: "limit" })

    // A player has one slot for as long as they are in the match, so only a whole snapshot says it.
    const who = frame._tag === "Full" && player !== null
      ? freeze({ id: player as Player.Id, slot: frame.slot! }) : whose
    // Publish only after every edit and application codec has succeeded.
    const view: View = Object.freeze({
      match: frame._tag === "Full" ? frame.match : match!, player: who, tick,
      // Numbers are given in the order in which nodes come, so a node is after the one above it.
      nodes: Object.freeze(Array.from(rows.values()).sort((a, b) => a.id - b.id))
    })
    if (frame._tag === "Full") {
      whose = who
      match = frame.match
      stream = frame.stream
    }
    current = { view, rows }
    retain(points, tick, current, history)
    return reply(frame._tag, tick)
  }

  return {
    get latest() { return current?.view as View<Nodes> | undefined },
    receive: packet => attempt("malformed", () => receive(packet))
  }
}
