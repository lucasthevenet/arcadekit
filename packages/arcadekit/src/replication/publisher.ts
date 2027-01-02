import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import * as Player from "../Player.js"
import type { State } from "../internal/kernel/records.js"
import { type Live, type Run, type Tree, within } from "../internal/node/tree.js"
import { randomId } from "../internal/randomId.js"
import { capacity } from "../internal/runtime.js"
import { diff } from "../internal/values.js"
import { type Data, type Implementation, seen, type Viewer, viewerOf } from "./implement.js"
import { Failure, type Listing, type Plan, type ProjectOptions } from "./model.js"
import { type Added, attempt, bounded, codecs, limits, protocol, readControl, retain } from "./wire.js"

type Fields = Readonly<Record<string, Schema.Json>>
/** One node as the viewer knows it. The number of the game's own node stays here. */
interface Known {
  readonly id: number
  readonly type: string
  readonly above: number | null
  readonly mine: boolean
  readonly fields: Fields
}
/** A node of the commit to look at, below a node that the viewer knows, and whether it is in the viewer's own branch. */
interface Spot {
  readonly live: Live
  readonly above: number | null
  readonly own: boolean
}
interface Asked {
  readonly spot: Spot
  readonly one: Implementation
  readonly data: Run<Data | null>
}
interface Encoded {
  readonly tick: number
  readonly slot: number | undefined
  /** By the number that the node has in the game, each before those below it. */
  readonly nodes: ReadonlyMap<number, Known>
  /** The same nodes, by the number that the viewer knows them by. */
  readonly byId: ReadonlyMap<number, Known>
}

function checkMatch(match: string) {
  if (!match.trim() || match.length > 256) throw new TypeError("Invalid match identifier")
}

const added = ({ id, type, above, mine, fields }: Known): Added => [id, type, above, mine, fields]
/** The fields that differ, or nothing when all are the same. */
function changed(before: Fields, now: Fields): Fields | undefined {
  const fields = Object.entries(now).filter(([name, value]) => diff(before[name], value))
  return fields.length > 0 ? Object.fromEntries(fields) : undefined
}

/** Bind implementations to a listing. Each connection knows nodes, and a baseline, of its own. */
export function publishing(
  { name, version, nodes }: Listing, shown: readonly Implementation[], rate: number, options: ProjectOptions
): Plan {
  const { history, maxNodes, maxPacketBytes } = limits(options)
  const every = capacity(options.every ?? 1), keyframeEvery = capacity(options.keyframeEvery ?? 120)
  const codec = codecs(nodes), byRules = new Map(shown.map(one => [one.rules, one]))
  return {
    open(match, player) {
      checkMatch(match)
      if (player !== null && (player.length === 0 || player.length > 256)) throw new Failure({ reason: "protocol" })
      const stream = randomId(), sent = new Map<number, Encoded>()
      let next = 1
      let previous: Encoded | undefined, base: Encoded | undefined
      let lastFull = -Infinity, resetThrough = -1

      /** Ask about every node of the commit, from the root down. Nobody looks below one that the viewer does not see. */
      function look(tree: Tree, viewer: Viewer, first: string | undefined): Map<number, Known> {
        const found = new Map<number, Known>()
        // All of a game for one player is in the branch of that player.
        const open: Spot[] = [{ live: tree.root, above: null, own: player !== null && tree.solo && first === player }]
        const below = ({ live }: Spot, above: number | null, own: boolean) => {
          for (let i = live.children.length - 1; i >= 0; i--) open.push({ live: live.children[i]!, above, own })
        }
        const take = (spot: Spot, { contract: { key: type } }: Implementation, data: Data | null) => {
          if (data === null) return
          const { live, above } = spot, had = previous?.nodes.get(live.id), mine = own(spot), fields = codec.get(type)!.encode(data)
          // One that was out of sight gets another number, or its viewer could tell that it is the same one.
          const now = had ? { ...had, fields } : { id: next++, type, above, mine, fields }
          found.set(live.id, now)
          below(spot, now.id, mine)
        }
        const own = ({ live: { owner }, own }: Spot) => owner ? owner.id === player : own
        /** Go on to the next node that has something to be asked. */
        const walk = (): Asked | undefined => {
          // One too many is enough to know that they are.
          for (let spot = open.pop(); spot && found.size <= maxNodes; spot = open.pop()) {
            const { live } = spot, one = byRules.get(live.kind.key)
            if (live.freed) continue
            if (!one) {
              below(spot, spot.above, own(spot))
              continue
            }
            const data = seen(one, live, viewer, previous?.nodes.has(live.id) === true)
            if (Effect.isEffect(data)) return { spot, one, data }
            take(spot, one, data)
          }
          return undefined
        }
        let now = walk()
        // All of them are one piece of work. To begin one for each node would cost more than what most of them ask.
        if (now) tree.read(tree.root, () => Effect.whileLoop({
          while: () => now !== undefined, body: () => within(now!.spot.live, () => now!.data),
          step(data) {
            take(now!.spot, now!.one, data ?? null)
            now = walk()
          }
        }))
        if (found.size > maxNodes) throw new Failure({ reason: "limit" })
        return found
      }

      function capture({ tick, players, game }: State): Encoded {
        const seat = player === null ? undefined : players.find(({ id }) => id === player)
        if (player !== null && !seat) throw new Failure({ reason: "protocol" })
        const viewer = viewerOf(seat ? Object.freeze({ id: Player.Id.make(seat.id), slot: seat.slot }) : null)
        const nodes = look(game.tree.lease(game), viewer, players[0]?.id)
        return { tick, slot: seat?.slot, nodes, byId: new Map(Array.from(nodes.values(), one => [one.id, one])) }
      }

      function snapshot(state: State) {
        const { tick } = state
        if (!Number.isSafeInteger(tick) || tick < 0 || previous && tick <= previous.tick) {
          throw new Failure({ reason: "protocol" })
        }
        if (previous && tick - previous.tick < every) return
        const current = capture(state), { slot, nodes, byId } = current
        const full = () => JSON.stringify({
          _tag: "Full", stream, protocol, name, version, rate, match, player, slot, tick, add: Array.from(nodes.values(), added)
        })
        let packet: string, keyframe = false
        if (!base || !sent.has(base.tick) || tick - lastFull >= keyframeEvery) {
          packet = full()
          keyframe = true
        } else {
          const add: Added[] = [], put: (readonly [number, Fields])[] = [], remove: number[] = []
          for (const one of nodes.values()) {
            const before = base.byId.get(one.id), fields = before && changed(before.fields, one.fields)
            if (!before) add.push(added(one))
            else if (fields) put.push([one.id, fields])
          }
          for (const id of base.byId.keys()) if (!byId.has(id)) remove.push(id)
          packet = JSON.stringify({ _tag: "Delta", stream, tick, base: base.tick, add, put, remove })
          if (remove.length > 0 && add.length + put.length + remove.length >= nodes.size) {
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
        // A member the match has not enrolled yet hears nothing, because the game does not know it yet. Its first snapshot
        // is the first commit that holds it.
        snapshot: state => player !== null && !state.roster.includes(player) ? undefined : attempt("projection", () => snapshot(state)),
        control: packet => attempt("malformed", () => control(packet))
      }
    }
  }
}
