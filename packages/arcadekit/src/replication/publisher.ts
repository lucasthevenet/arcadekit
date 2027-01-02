import * as Effect from "effect/Effect"
import type { State } from "../internal/kernel/records.js"
import { type Live, type Run, within } from "../internal/node/tree.js"
import { randomId } from "../internal/randomId.js"
import { capacity } from "../internal/runtime.js"
import { diff } from "../internal/values.js"
import * as Player from "../Player.js"
import { type Viewer, viewerOf } from "./audience.js"
import { type Board, boards, type Fields, type Stop } from "./board.js"
import { Failure, type Listing, type Publisher } from "./model.js"
import { type Added, attempt, bounded, codecs, limits, protocol, readControl, retain } from "./wire.js"

/** One node as the viewer knows it. The number of the game's own node stays here. */
interface Known {
  readonly id: number
  readonly type: string
  readonly above: number | null
  readonly mine: boolean
  readonly fields: Fields
}
interface Encoded {
  readonly tick: number
  readonly slot: number | undefined
  /** By the number that the node has in the game, each before those below it. */
  readonly nodes: ReadonlyMap<number, Known>
}

export interface PublisherOptions {
  /** Explicitly pass null for a spectator. */
  readonly player: string | null
  readonly match: string
  /** How many ticks the match runs in a second. Defaults to 60. */
  readonly rate?: number
}

function checkMatch(match: string) {
  if (!match.trim() || match.length > 256) throw new TypeError("Invalid match identifier")
}

const added = ({ id, type, above, mine, fields }: Known): Added => [id, type, above, mine, fields]
/** The fields that differ, or nothing when all are the same. */
function changed(before: Fields, now: Fields): Fields | undefined {
  if (before === now) return undefined
  const fields = Object.entries(now).filter(([name, value]) => diff(before[name], value))
  return fields.length > 0 ? Object.fromEntries(fields) : undefined
}

function prepared(listing: Listing) {
  return {
    ...limits(listing), every: capacity(listing.every ?? 1), keyframeEvery: capacity(listing.keyframeEvery ?? 120),
    board: boards(codecs(listing.nodes))
  }
}
const ready = new WeakMap<Listing, ReturnType<typeof prepared>>()
/** All publishers of a listing read a commit once between them. */
function preparedFor(listing: Listing) {
  const known = ready.get(listing) ?? prepared(listing)
  ready.set(listing, known)
  return known
}

/**
 * What a room sends to one viewer, for custom transports. Give each commit to `snapshot`, send what it answers to the
 * {@link receiver} at the other end, and pass its replies to `control`. Publishers of one listing share the work, so make
 * one for each viewer and give all of them the same commit.
 */
export function publisher(listing: Listing, { player, match, rate = 60 }: PublisherOptions): Publisher {
  const { name, version } = listing, { board, every, keyframeEvery, history, maxNodes, maxPacketBytes } = preparedFor(listing)
  checkMatch(match)
  if (player !== null && (player.length === 0 || player.length > 256)) throw new Failure({ reason: "protocol" })
  const stream = randomId(), sent = new Map<number, Encoded>()
  let next = 1
  let previous: Encoded | undefined, base: Encoded | undefined
  let lastFull = -Infinity, resetThrough = -1

  const isMine = ({ owner }: Stop) => owner !== undefined && owner === player

  /** Go through the nodes of the commit, from the root down. Nobody looks below one that the viewer does not see. */
  function look({ tree, stops, at }: Board, viewer: Viewer): Map<number, Known> {
    const found = new Map<number, Known>()
    /** By the place of a stop: the number that the viewer knows it by, or else the nearest one above it. */
    const numbers: (number | null)[] = []
    let place = 0, seen: boolean | undefined
    const take = (stop: Stop) => {
      const { live, page, above } = stop
      const over = above < 0 ? null : numbers[above]!
      numbers[place] = over
      if (!page) return
      const mine = isMine(stop), fields = page.known(at, mine)!, had = previous?.nodes.get(live.id)
      // One that was out of sight gets another number, or its viewer could tell that it is the same one.
      const now = !had ? { id: next++, type: page.codec.key, above: over, mine, fields } : had.fields === fields ? had : { ...had, fields }
      found.set(live.id, now)
      numbers[place] = now.id
    }
    /** Go on to the next node that has something to be asked. */
    const walk = (): { readonly live: Live; readonly ask: () => Run } | undefined => {
      // One too many is enough to know that they are.
      while (place < stops.length && found.size <= maxNodes) {
        const stop = stops[place]!, { live, rule, page } = stop
        if (rule && seen === undefined) {
          const answer = rule(viewer, previous?.nodes.has(live.id) === true)
          if (Effect.isEffect(answer)) return { live, ask: () => Effect.map(answer as Run<unknown>, answer => { seen = answer === true }) }
          seen = answer === true
        }
        if (seen === false) place = stop.end
        else {
          const mine = isMine(stop)
          if (page && !page.known(at, mine)) return { live, ask: () => page.read(live, at, mine) }
          take(stop)
          place++
        }
        seen = undefined
      }
      return undefined
    }
    let now = walk()
    // All of them are one piece of work. To begin one for each node would cost more than what most of them ask.
    if (now) tree.read(tree.root, () => Effect.whileLoop({
      while: () => now !== undefined, body: () => within(now!.live, now!.ask), step() { now = walk() }
    }))
    if (found.size > maxNodes) throw new Failure({ reason: "limit" })
    return found
  }

  function capture({ tick, players, game }: State): Encoded {
    const seat = player === null ? undefined : players.find(({ id }) => id === player)
    if (player !== null && !seat) throw new Failure({ reason: "protocol" })
    const viewer = viewerOf(seat ? Object.freeze({ id: Player.Id.make(seat.id), slot: seat.slot }) : null)
    return { tick, slot: seat?.slot, nodes: look(board(game, players), viewer) }
  }

  function snapshot(state: State) {
    const { tick } = state
    if (!Number.isSafeInteger(tick) || tick < 0 || previous && tick <= previous.tick) {
      throw new Failure({ reason: "protocol" })
    }
    if (previous && tick - previous.tick < every) return
    const current = capture(state), { slot, nodes } = current
    const full = () => JSON.stringify({
      _tag: "Full", stream, protocol, name, version, rate, match, player, slot, tick, add: Array.from(nodes.values(), added)
    })
    let packet: string, keyframe = false
    if (!base || !sent.has(base.tick) || tick - lastFull >= keyframeEvery) {
      packet = full()
      keyframe = true
    } else {
      const add: Added[] = [], put: (readonly [number, Fields])[] = [], remove: number[] = []
      for (const [node, one] of nodes) {
        const before = base.nodes.get(node)
        if (before?.id !== one.id) {
          add.push(added(one))
          continue
        }
        const fields = changed(before.fields, one.fields)
        if (fields) put.push([one.id, fields])
      }
      // One that was away in between has another number by now, so the one that it had goes.
      for (const [node, { id }] of base.nodes) if (nodes.get(node)?.id !== id) remove.push(id)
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
      if (acknowledged) {
        base = acknowledged
        // None before it can become the baseline any more.
        for (const tick of sent.keys()) if (tick < acknowledged.tick) sent.delete(tick)
      }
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
