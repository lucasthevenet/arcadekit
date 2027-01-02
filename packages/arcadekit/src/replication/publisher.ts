/** One connection's encoder: which packets a viewer is sent of what they are to know. It knows neither games nor interest. */
import type * as Schema from "effect/Schema"
import { randomId } from "../internal/randomId.js"
import { capacity } from "../internal/runtime.js"
import { diff } from "../internal/values.js"
import type { Any } from "./contract.js"
import { attempt, Failure } from "./failure.js"
import type { Exposed } from "./projection.js"
import { bounded, type Limits, limits, readControl, retain } from "./wire.js"

/** How a view is sent. None of it changes what a page gets to know. */
export interface Delivery extends Limits {
  /** Publish once per N confirmed ticks. The first snapshot is immediate. */
  readonly every?: number
  /** Force a full snapshot after this many simulation ticks. Defaults to 120. */
  readonly keyframeEvery?: number
}

/** A single connection's encoder. Control packets can acknowledge a sent snapshot or request a full refresh. */
export interface Publisher {
  /** Names the snapshots of this encoder. Each control packet for it says the same name. */
  readonly stream: string
  /** The next packet, or nothing when none is due. Only then is it asked what the viewer is to know. */
  readonly snapshot: (tick: number, slot: number | undefined, expose: () => Exposed) => string | undefined
  readonly control: (packet: string) => void
}

type Encoded = {
  readonly tick: number
  readonly shared: Schema.Json
  readonly owner: Schema.Json | undefined
  readonly slot: number | undefined
  readonly entities: Map<string, Schema.Json>
}

function checkMatch(match: string) {
  if (!match.trim() || match.length > 256) throw new TypeError("Invalid match identifier")
}

export function delivery(contract: Any, options: Delivery, rate: number) {
  const { history, maxEntities, maxPacketBytes } = limits(options)
  const every = capacity(options.every ?? 1), keyframeEvery = capacity(options.keyframeEvery ?? 120)
  return {
    open(match: string, player: string | null): Publisher {
      checkMatch(match)
      if (player !== null && (!player || player.length > 256)) throw new Failure({ reason: "protocol" })
      const stream = randomId(), sent = new Map<number, Encoded>()
      let previous: Encoded | undefined, base: Encoded | undefined
      let lastFull = -Infinity, resetThrough = -1

      function capture(tick: number, slot: number | undefined, { shared, owner, rows }: Exposed): Encoded {
        const entities = new Map<string, Schema.Json>()
        rows(id => previous?.entities.has(id) ?? false, (id, value) => {
          if (typeof id !== "string" || !id.trim() || id.length > 256 || entities.has(id)) {
            throw new TypeError("Expected unique, nonempty network IDs up to 256 characters")
          }
          if (entities.size >= maxEntities) throw new Failure({ reason: "limit" })
          entities.set(id, value)
        })
        return { tick, slot, shared, owner, entities }
      }

      function snapshot(tick: number, slot: number | undefined, expose: () => Exposed) {
        if (!Number.isSafeInteger(tick) || tick < 0 || previous && tick <= previous.tick) {
          throw new Failure({ reason: "protocol" })
        }
        if (previous && tick - previous.tick < every) return
        const current = capture(tick, slot, expose()), { shared, owner, entities } = current
        const full = () => JSON.stringify({
          _tag: "Full", stream, protocol: 4, name: contract.key, version: contract.version, rate,
          match, player, slot, tick, shared, owner, put: Array.from(entities)
        })
        let packet: string, keyframe = false
        if (!base || !sent.has(base.tick) || tick - lastFull >= keyframeEvery) {
          packet = full()
          keyframe = true
        } else {
          const put: Array<[string, Schema.Json]> = [], remove: string[] = []
          for (const [id, value] of entities) {
            if (diff(base.entities.get(id), value)) put.push([id, value])
          }
          for (const id of base.entities.keys()) if (!entities.has(id)) remove.push(id)
          packet = JSON.stringify({
            _tag: "Delta", stream, tick, base: base.tick, put, remove,
            shared: diff(base.shared, shared) ? shared : undefined,
            owner: diff(base.owner, owner) ? owner : undefined
          })
          if (remove.length && put.length + remove.length >= entities.size) {
            const complete = full()
            if (complete.length < packet.length) {
              packet = complete
              keyframe = true
            }
          }
        }
        bounded(packet, maxPacketBytes)
        if (keyframe) lastFull = tick
        retain(sent, tick, current, history)
        previous = current
        return packet
      }

      function control(packet: string) {
        const request = readControl(JSON.parse(bounded(packet, 262_144)))
        if (!previous || request.stream !== stream || request.tick > previous.tick) {
          throw new Failure({ reason: "protocol" })
        }
        if (request._tag === "Resync") {
          resetThrough = previous.tick
          base = undefined
          sent.clear()
        } else if (request.tick > resetThrough && (!base || request.tick > base.tick)) {
          const acknowledged = sent.get(request.tick)
          // An ACK can arrive after its snapshot has aged out. Never infer a baseline from a tick alone.
          if (acknowledged) base = acknowledged
          else if (request.tick >= (sent.keys().next().value ?? Infinity)) throw new Failure({ reason: "protocol" })
        }
      }

      return {
        stream,
        snapshot: (...given) => attempt("projection", () => snapshot(...given)),
        control: packet => attempt("malformed", () => control(packet))
      }
    }
  }
}
