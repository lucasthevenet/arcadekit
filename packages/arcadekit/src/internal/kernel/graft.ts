/**
 * The two trees of a machine whose sessions predict.
 *
 * The simulation of a session hangs on the local tree, below the node that selected it. While the session runs ahead
 * of what it has confirmed there are two commits to hang there, so there are two trees around the same local scenes.
 * The confirmed tree is the one that lives: local scenes read it and hear it, and it mounts and unmounts them, so
 * nothing they do has to be taken back. The predicted tree is the one a player sees: views draw it, and a click lands
 * in it.
 */
import { type Foreign, type Inside, type Live, placeOf, type Seat } from "./records.js"

/** The stations inside a session: its whole roster, when nothing narrows them. */
export const seatsIn = ({ seats, roster }: Inside): readonly Seat[] =>
  seats ?? roster.map((player, seat) => Object.freeze({ seat, player }))

/** Where a node of a session's simulation sits in the local tree. Its root takes the path of the session node. */
export const shownAt = (session: string, { under, within }: Foreign) =>
  under === undefined ? session : session + within.slice(within.indexOf("/"))

/** Hang one commit of a simulation below its session node, and answer with its nodes in tree order. */
export function graft(session: Live, nodes: readonly Foreign[], seats?: readonly Seat[]): readonly Live[] {
  const made = new Map<string, Live>()
  for (const foreign of nodes) {
    const parent = foreign.under === undefined ? session : made.get(foreign.under)
    if (!parent) continue
    const live: Live = {
      node: { ...foreign.node, path: shownAt(session.node.path, foreign) }, scene: foreign.scene, props: foreign.props,
      parent, owner: foreign.owner, children: [], ...(foreign.slot !== undefined && { slot: foreign.slot }),
      ...(foreign.parts !== undefined && { parts: foreign.parts }),
      ...(seats && { seats }), remote: { at: session.node.path, within: foreign.within, tick: foreign.tick }
    }
    parent.children.push(live)
    made.set(foreign.within, live)
  }
  return [...made.values()]
}

/** One of the two trees, asked about a node of the other. */
export interface Twins {
  /** The node that stands in the same place here, if one does. */
  readonly find: (live: Live) => Live | undefined
  /** The node to read this tree from. Where none stands, a stand-in reads what is above it, and nothing finds it. */
  readonly from: (live: Live) => Live
}

function twins(order: readonly Live[] = []) {
  const nodes = new Map(order.map(live => [placeOf(live), live]))
  const standing: typeof nodes = new Map()
  const from = (live: Live): Live => {
    const place = placeOf(live), found = nodes.get(place) ?? standing.get(place)
    if (found) return found
    const made: Live = { ...live, parent: live.parent && from(live.parent), children: [] }
    standing.set(place, made)
    return made
  }
  return {
    add: (live: Live) => void nodes.set(placeOf(live), live),
    find: (live: Live) => nodes.get(placeOf(live)),
    from
  }
}

export interface Foreseen {
  /** Every node of the predicted tree, each one after its parent. */
  readonly order: readonly Live[]
  readonly predicted: Twins
  readonly confirmed: Twins
}

/** Both trees are one while no session predicts. */
const one: Twins = { find: live => live, from: live => live }

/**
 * Build the predicted tree beside the confirmed one, whose nodes are `order`. It holds a copy of every local node in
 * the place of the original, also below a simulation node that the prediction no longer has.
 */
export function foresee(order: readonly Live[], inside: (path: string) => Inside | undefined): Foreseen {
  const sessions = new Map<Live, Inside>()
  for (const live of order) {
    const seen = live.session === undefined ? undefined : inside(live.node.path)
    if (seen) sessions.set(live, seen)
  }
  if (![...sessions.values()].some(seen => seen.predicted !== undefined)) return { order, predicted: one, confirmed: one }
  const predicted = twins(), made: Live[] = []
  const add = (live: Live) => {
    predicted.add(live)
    made.push(live)
  }
  for (const live of order) {
    if (live.remote !== undefined) continue
    const copy: Live = { ...live, parent: live.parent && predicted.from(live.parent), children: [] }
    copy.parent?.children.push(copy)
    add(copy)
    const seen = sessions.get(live)
    if (seen) graft(copy, seen.predicted ?? seen.nodes, seatsIn(seen)).forEach(add)
  }
  return { order: made, predicted, confirmed: twins(order) }
}
