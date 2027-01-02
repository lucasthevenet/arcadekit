import { freeze } from "../internal/data.js"
import type * as Player from "../Player.js"
import { codecs } from "./codecs.js"
import type { Any, EntityOf, View } from "./contract.js"
import { attempt, Failure } from "./failure.js"
import { bounded, type Limits, limits, readFrame, retain } from "./wire.js"

export interface Update {
  readonly _tag: "Full" | "Delta" | "Stale" | "Resync"
  readonly tick: number
  readonly reply: string
}

export interface ReceiverOptions extends Limits {
  /** Explicitly pass null for a spectator. */
  readonly player: string | null
  readonly match?: string
}

export interface Receiver<out C extends Any> {
  readonly latest: View<C> | undefined
  readonly receive: (packet: string) => Update
}

/** A bounded, synchronous decoder for custom transports. Return each reply to the publisher. */
export function receiver<C extends Any>(contract: C, options: ReceiverOptions): Receiver<C> {
  type Point = { view: View<C>; rows: Map<string, EntityOf<C>> }
  const { history, maxEntities, maxPacketBytes } = limits(options)
  const codec = codecs(contract)
  const { player } = options
  const points = new Map<number, Point>()
  let current: Point | undefined, stream: string | undefined
  let whose: Player.Info | null = null
  let match = options.match

  function reply(_tag: Update["_tag"], tick: number): Update {
    return { _tag, tick, reply: JSON.stringify({ _tag: _tag === "Resync" ? "Resync" : "Ack", stream, tick }) }
  }

  function receive(packet: string): Update {
    const frame = readFrame(JSON.parse(bounded(packet, maxPacketBytes)))
    const { tick, put } = frame
    if (stream !== undefined && stream !== frame.stream) throw new Failure({ reason: "protocol" })
    if (frame._tag === "Full") {
      if (frame.name !== contract.key || frame.version !== contract.version || frame.player !== player || (frame.slot === undefined) !== (player === null) ||
          match !== undefined && frame.match !== match) {
        throw new Failure({ reason: "protocol" })
      }
    } else if (!current || frame.base >= tick) throw new Failure({ reason: "protocol" })
    const privateView = player !== null && !!codec.owner
    if (frame.owner !== undefined && !privateView || frame._tag === "Full" && privateView && frame.owner === undefined) {
      throw new Failure({ reason: "protocol" })
    }
    if (current && tick <= current.view.tick) return reply("Stale", current.view.tick)
    if (put.length > maxEntities || frame._tag === "Delta" && frame.remove.length > maxEntities) {
      throw new Failure({ reason: "limit" })
    }

    const base = frame._tag === "Delta" ? points.get(frame.base) : undefined
    if (frame._tag === "Delta" && !base) return reply("Resync", tick)
    const shared = frame.shared === undefined ? base!.view.shared : codec.shared.decode(frame.shared)
    const owner = frame.owner === undefined ? base?.view.owner : codec.owner!.decode(frame.owner)
    const rows = new Map(base?.rows), seen = new Set<string>()
    if (frame._tag === "Delta") {
      for (const id of frame.remove) {
        if (!rows.delete(id)) throw new Failure({ reason: "malformed" })
        seen.add(id)
      }
    }
    for (const [id, data] of put) {
      if (!id.trim() || seen.has(id)) throw new Failure({ reason: "malformed" })
      seen.add(id)
      rows.set(id, codec.entity.decode(data) as never)
    }
    if (rows.size > maxEntities) throw new Failure({ reason: "limit" })

    // A player has one slot for as long as they are in the match, so only a whole snapshot says it.
    const who = frame._tag === "Full" && player !== null
      ? { id: player as Player.Id, slot: frame.slot! } : whose
    // Publish only after every edit and application codec has succeeded.
    const view = freeze({
      match: frame._tag === "Full" ? frame.match : match!, player: who, tick, shared, owner,
      entities: Array.from(rows.keys()).sort().map(id => ({ id, value: rows.get(id)! }))
    }) as unknown as View<C>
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
    get latest() { return current?.view },
    receive: packet => attempt("malformed", () => receive(packet))
  }
}
