import type * as Schema from "effect/Schema"
import type * as Message from "../Message.js"
import type * as Player from "../Player.js"
import { randomId } from "../internal/randomId.js"
import { capacity } from "../internal/runtime.js"
import { checkMatch } from "../multiplayer/wire.js"
import { diff } from "../replay/values.js"
import { Failure, type Contract, type Plan, type Projection, type EntityProjection } from "./model.js"
import { attempt, bounded, codecs, limits, readControl, retain } from "./wire.js"

type Encoded = {
  readonly tick: number
  readonly shared: Schema.Json
  readonly owner: Schema.Json | undefined
  readonly entities: Map<string, Schema.Json>
}

/**
 * What the encoder needs of the authority behind whatever state it projects: the build both ends must agree on, the
 * committed tick, who may receive at all, and where a recipient stands at one commit. An old scene and a kernel
 * session each answer this, which is why one encoder serves both.
 */
export interface Source<T> {
  readonly signature: string
  /** Whether a name can be a recipient of this game at all. Checked once, when the connection opens. */
  readonly knows: (player: string) => boolean
  readonly tick: (state: T) => number
  /** Where a recipient stands at this commit, or `undefined` when nobody holds its place. */
  readonly seated: (state: T, player: string) => { readonly slot: number; readonly member: Player.Id } | undefined
  /** The player messages the authority accepts, so a public contract cannot omit one. */
  readonly messages: readonly Message.Any[]
}

/** Bind projections to the authority. Each connection has a separate visibility set and baseline. */
export function project<T, P extends string, S, V, O, X>(
  source: Source<T>, contract: Contract<S, V, O>,
  options: Projection<T, NoInfer<P>, X, NoInfer<S>, NoInfer<V>, NoInfer<O>>
): Plan<T, P> {
  const { history, maxEntities, maxPacketBytes } = limits(options)
  const every = capacity(options.every ?? 1), keyframeEvery = capacity(options.keyframeEvery ?? 120)
  const codec = codecs(contract)
  if (!!codec.owner !== !!options.owner) throw new TypeError("Owner schema and projection must be supplied together")
  const rows = options.entities ? options as EntityProjection<T, P, X, V> : undefined
  if (!!contract.entity !== !!rows) throw new TypeError("Entity schema and projection must be supplied together")
  if (contract.messages) {
    const allowed = new Set(source.messages)
    if (allowed.size !== contract.messages.length || contract.messages.some(message => !allowed.delete(message))) {
      throw new TypeError("Public messages must match the player messages declared by the scene")
    }
  }
  const { signature } = source
  return {
    signature,
    open(match, player, accepted = 0, generation = 1) {
      checkMatch(match)
      if (player !== null && (!source.knows(player) || player.length > 256)) throw new Failure({ reason: "protocol" })
      const stream = randomId()
      let member: Player.Id | undefined
      const sent = new Map<number, Encoded>()
      let previous: Encoded | undefined, base: Encoded | undefined
      let lastFull = -Infinity, resetThrough = -1

      function capture(state: T): Encoded {
        let owner: Schema.Json | undefined
        if (player !== null && codec.owner) {
          const seat = source.seated(state, player)
          if (!seat || (member !== undefined && member !== seat.member)) {
            throw new Failure({ reason: "protocol" })
          }
          member = seat.member
          owner = codec.owner.encode(options.owner!(state, { player, slot: seat.slot, member }))
        }
        const include = rows?.interest(state, player)
        const entities = new Map<string, Schema.Json>()
        if (rows && include) for (const item of rows.entities(state, player)) {
          const id = rows.id(item)
          if (include(item, previous?.entities.has(id) ?? false) !== true) continue
          if (typeof id !== "string" || !id.trim() || id.length > 256 || entities.has(id)) {
            throw new TypeError("Expected unique, nonempty network IDs up to 256 characters")
          }
          if (entities.size >= maxEntities) throw new Failure({ reason: "limit" })
          entities.set(id, codec.entity.encode(rows.entity(item, state, player)))
        }
        return {
          tick: source.tick(state), entities,
          shared: codec.shared.encode(options.shared(state)),
          owner
        }
      }

      function snapshot(state: T) {
        const tick = source.tick(state)
        if (!Number.isSafeInteger(tick) || tick < 0 || previous && tick <= previous.tick) {
          throw new Failure({ reason: "protocol" })
        }
        if (previous && tick - previous.tick < every) return
        const current = capture(state)
        const { shared, owner, entities } = current
        const full = () => JSON.stringify({
          _tag: "Full", protocol: 1, name: contract.name, version: contract.version,
          game: signature, match, player, stream, tick, shared, owner, put: Array.from(entities),
          accepted: player === null ? undefined : accepted, generation: player === null ? undefined : generation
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
        const raw = JSON.parse(bounded(packet, 262_144))
        if (raw?._tag === "Input") return false
        const request = readControl(raw)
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
        return true
      }

      return {
        snapshot: (state: T) => attempt("projection", () => snapshot(state)),
        control: packet => attempt("malformed", () => control(packet))
      }
    }
  }
}
