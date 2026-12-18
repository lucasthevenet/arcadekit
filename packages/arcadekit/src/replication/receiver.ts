import { freeze } from "../internal/data.js"
import { Failure, type Contract, type Limits, type Update, type View } from "./model.js"
import { attempt, bounded, codecs, limits, readFrame, retain } from "./wire.js"

export interface ReceiverOptions extends Limits {
  /** Explicitly pass null for a spectator. */
  readonly player: string | null
  readonly match?: string
  readonly signature?: string
}

export interface Receiver<S, V, O> {
  readonly latest: View<S, V, O> | undefined
  /** For a player: the last command id the host had accepted from them when this stream opened. */
  readonly accepted: number
  readonly generation: number
  readonly receive: (packet: string) => Update
  readonly sample: (tick: number) => View<S, V, O> | undefined
}

/** A bounded, synchronous decoder for custom transports and render clocks. Return each reply to the publisher. */
export function receiver<S, V, O>(
  contract: Contract<S, V, O>, options: ReceiverOptions
): Receiver<S, V, O> {
  type Point = { view: View<S, V, O>; rows: Map<string, V> }
  const { history, maxEntities, maxPacketBytes } = limits(options)
  const codec = codecs(contract)
  const { player } = options
  const points = new Map<number, Point>()
  const entered = new Map<string, number>()
  let current: Point | undefined, stream: string | undefined
  let match = options.match, signature = options.signature, accepted = 0, generation = 0

  function reply(_tag: Update["_tag"], tick: number): Update {
    return { _tag, tick, reply: JSON.stringify({ _tag: _tag === "Resync" ? "Resync" : "Ack", stream, tick }) }
  }

  function receive(packet: string): Update {
    const frame = readFrame(JSON.parse(bounded(packet, maxPacketBytes)))
    const { tick, put } = frame
    if (stream !== undefined && stream !== frame.stream) throw new Failure({ reason: "protocol" })
    if (frame._tag === "Full") {
      if (frame.name !== contract.name || frame.version !== contract.version || frame.player !== player ||
          (frame.accepted === undefined) !== (player === null) || (frame.generation === undefined) !== (player === null) ||
          match !== undefined && frame.match !== match || signature !== undefined && frame.game !== signature) {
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
      rows.set(id, codec.entity.decode(data))
    }
    if (rows.size > maxEntities) throw new Failure({ reason: "limit" })

    // Publish only after every edit and application codec has succeeded.
    const view: View<S, V, O> = freeze({
      match: frame._tag === "Full" ? frame.match : match!, player, tick, shared, owner,
      entities: Array.from(rows.keys()).sort().map(id => ({ id, value: rows.get(id)! }))
    })
    if (frame._tag === "Full") {
      match = frame.match
      stream = frame.stream
      signature = frame.game
      accepted = frame.accepted ?? 0
      generation = frame.generation ?? 0
    }
    for (const id of entered.keys()) if (!rows.has(id)) entered.delete(id)
    for (const id of rows.keys()) if (!entered.has(id)) entered.set(id, tick)
    current = { view, rows }
    retain(points, tick, current, history)
    return reply(frame._tag, tick)
  }

  function sample(tick: number) {
    if (!Number.isFinite(tick)) throw new RangeError("Expected a finite presentation tick")
    if (!current) return
    const latest = current.view, blend = contract.interpolate
    if (!blend || tick >= latest.tick) return latest
    let a = points.values().next().value!, b = a
    for (const point of points.values()) {
      b = point
      if (b.view.tick > tick) break
      a = point
    }
    const at = Math.max(tick, a.view.tick)
    const alpha = a === b ? 0 : (at - a.view.tick) / (b.view.tick - a.view.tick)
    // Visibility and private data always come from the newest frame. Never blend across an absence.
    const entities = latest.entities.map(row => {
      const { id } = row
      if (entered.get(id)! > a.view.tick) return row
      const from = a.rows.get(id)!, to = b.rows.get(id)!
      return { id, value: alpha === 0 ? from : blend(from, to, alpha) }
    })
    return freeze({ ...latest, tick: at, entities })
  }

  return {
    get latest() { return current?.view },
    get generation() { return generation },
    get accepted() { return accepted },
    receive: packet => attempt("malformed", () => receive(packet)),
    sample
  }
}
