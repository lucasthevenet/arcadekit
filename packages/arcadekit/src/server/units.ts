/**
 * What both ends of a link of a game with secrets agree on: how a part of the game is taken apart, and what a packet has.
 *
 * A unit is a node that joined a group, or the root, with all that its `make` added. Its nodes have an order that is the
 * same on both ends, because `make` adds the same ones every time. A group is one of them, and its members are units.
 */
import type { Countdown, Live } from "../internal/node/tree.js"

/** What a packet has besides its tick. */
export const Has = { first: 1, eyes: 2 } as const
/** What it tells one eye. */
export const Tells = { players: 1, gone: 2, fresh: 4, changes: 8, said: 16 } as const

/** The nodes of a unit, each before those below it. */
export function nodesOf<N extends { readonly children: readonly N[]; readonly born?: unknown }>(top: N): readonly N[] {
  const all: N[] = []
  const visit = (node: N) => {
    all.push(node)
    for (const child of node.children) if (!child.born) visit(child)
  }
  visit(top)
  return all
}

/** The countdown of a timer, with its fields in one order. */
export const countdown = (now: unknown) => typeof now === "object" && now !== null && "left" in now
  ? { left: now.left, every: (now as NonNullable<Countdown>).every } : now

/** How fast the timer with this cell goes. One of a node that has ended stands still. */
export const paceOf = (node: Live, cell: number) => node.freed ? 0 : node.timers.find(timer => timer.cell === cell)!.time.pace
