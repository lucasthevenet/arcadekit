/**
 * Who receives which action of which player. It is decided once per tick from the tree as the last tick left it, so a
 * node that captures input from tick T on holds it back from T + 1, and the answer is the same for every handler.
 */
import type { Frame } from "../../input/frame.js"
import { isPress } from "../input.js"
import type { Live, Tree } from "./tree.js"

/** What a node holds back from everything that is neither the node nor below it. */
export interface Capture {
  readonly actions: "all" | ReadonlySet<string>
  /** The player whose input it holds back. Without one it is that of everybody. */
  readonly player: string | undefined
}

export interface Routing {
  readonly hears: (node: Live, player: string, action: string) => boolean
  /** The node that captures everything of everybody, if one does. A page is inert outside it. */
  readonly modal: Live | undefined
  /** Buttons that are still down after a press that belonged to a captor. Nobody else hears them until they are let go. */
  readonly spent: Readonly<Record<string, readonly string[]>>
}

interface Captor extends Capture {
  readonly node: Live
}

/** Keys that a page takes for one of its nodes, beside what nodes hold back themselves. */
export interface Claim extends Captor {
  /** Where the page itself waits for which actions, as a handler there would. */
  readonly waiting: readonly { readonly node: Live; readonly actions: ReadonlySet<string> }[]
}

export const nobody: Routing["spent"] = Object.freeze({})
const open: Routing = Object.freeze({ hears: () => true, modal: undefined, spent: nobody })

export const inside = (node: Live, other: Live): boolean => {
  for (let at: Live | undefined = node; at; at = at.parent) if (at === other) return true
  return false
}

/**
 * From the outside in. Among the captors no other captor contains, one that holds back everybody beats one for a single
 * player, and then the newest wins. The captors inside that one compete again by the same rule, so a player's panel keeps
 * its player inside a dialog, and the dialog still beats a panel outside it.
 */
function front(captors: readonly Captor[]): Captor | undefined {
  const outer = captors.filter(one => !captors.some(other => other.node !== one.node && inside(one.node, other.node)))
  const winner = outer.reduce<Captor | undefined>((best, next) => {
    if (!best) return next
    if ((best.player === undefined) !== (next.player === undefined)) return best.player === undefined ? best : next
    return best.node.id > next.node.id ? best : next
  }, undefined)
  if (!winner) return undefined
  const nested = captors.filter(one => one.node !== winner.node && inside(one.node, winner.node))
  return nested.length > 0 ? front(nested) : winner
}

/** Who holds this action back, whoever does it. */
export const holderOf = (tree: Tree, action: string): Captor | undefined =>
  front(tree.captors().filter(({ actions }) => actions === "all" || actions.has(action)))
/** The node that holds back everything of everybody. */
export const modalOf = (tree: Tree): Live | undefined =>
  front(tree.captors().filter(({ actions, player }) => actions === "all" && player === undefined))?.node

export function route(
  tree: Tree, frames: Readonly<Record<string, Frame>>, spent: Routing["spent"], globals: ReadonlySet<string>
): Routing {
  const claim = tree.page?.claim, captors = claim ? [...tree.captors(), claim] : tree.captors()
  if (captors.length === 0 && spent === nobody) return open
  const captor = (player: string, action: string) => globals.has(action) ? undefined
    : front(captors.filter(one =>
      (one.player === undefined || one.player === player) && (one.actions === "all" || one.actions.has(action))))
  const blocked = new Map(Object.entries(frames).map(([player, { actions, groups }]) => {
    const held = (action: string) => {
      const value = actions[action]
      return isPress(value) && value.held
    }
    const now = new Set(spent[player]?.filter(held))
    // A new press is decided afresh.
    for (const [action, value] of Object.entries(actions)) if (isPress(value) && value.pressed) now.delete(action)
    for (const group of groups) {
      // One key can mean several things. The press is for the front captor in which somebody waits for it, and then it means
      // nothing else.
      const taken = group.map(action => [action, captor(player, action)] as const)
      const winner = front(taken.flatMap(([action, one]) =>
        one && tree.waits(one.node, player, action) ? [one] : []))
      if (winner) for (const [action, one] of taken) if (!globals.has(action) && one?.node !== winner.node) now.add(action)
    }
    return [player, now] as const
  }))
  // What a captor held back while it went down stays with it, so letting go of the captor does not start it elsewhere.
  const later = Object.entries(frames).flatMap(([player, { actions }]) => {
    const kept = [...blocked.get(player)!].filter(action => {
      const value = actions[action]
      return isPress(value) && value.held
    })
    return kept.length > 0 ? [[player, Object.freeze(kept.sort())] as const] : []
  })
  return {
    hears(node, player, action) {
      if (blocked.get(player)?.has(action)) return false
      const winner = captor(player, action)
      return !winner || inside(node, winner.node)
    },
    modal: modalOf(tree),
    spent: later.length > 0 ? Object.freeze(Object.fromEntries(later)) : nobody
  }
}
