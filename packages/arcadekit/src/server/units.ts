/**
 * What both ends of a link of a game with `authority: "server"` agree on: how a part of the game is taken apart, and what a
 * packet has.
 *
 * A unit is a node that joined a group, or the root, with all that its `make` added. Its nodes have an order that is the
 * same on both ends, because `make` adds the same ones every time. A group is one of them, and its members are units.
 *
 * Both ends also count the nodes that the room tells of. What a player sends names a node by that number. It is never used
 * for another node, so it cannot come to mean one while it is on its way.
 */
import type { Frame } from "../input/frame.js"
import { isTold } from "../internal/input.js"
import { renumbered } from "../internal/node/part.js"
import type { Countdown, Live } from "../internal/node/tree.js"

/** What a packet has besides its tick. */
export const Has = {
  first: 1, eyes: 2,
  /** From here on the other end has no geometry but that of the values it was told last. */
  forget: 4
} as const
/** What it tells one eye. */
export const Tells = { players: 1, gone: 2, fresh: 4, changes: 8, said: 16, steers: 32, areas: 64 } as const

/** For how many ticks a page keeps the tiles of a land that it made ahead of its room. It is about a second. */
export const keepOf = (dt: number) => Math.round(1 / dt)

/** The nodes of a unit, each before those below it. */
export function nodesOf<N extends { readonly children: readonly N[]; readonly born?: unknown }>(top: N): readonly N[] {
  if (top.children.length === 0) return [top]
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

/** Whether two countdowns are the same. */
export const together = (a: unknown, b: unknown) => a === b || typeof a === "object" && a !== null && "left" in a &&
  typeof b === "object" && b !== null && "left" in b && a.left === b.left && (a as NonNullable<Countdown>).every === (b as NonNullable<Countdown>).every

/** How fast the timer with this cell goes. One of a node that has ended stands still. */
export const paceOf = (node: Live, cell: number) => node.freed ? 0 : node.timers.find(timer => timer.cell === cell)!.time.pace

/** How many nodes one link was told of. */
export interface Count { nodes: number }

/** The frame of a player, with other numbers for the nodes that its messages refer to. */
export const naming = (frame: Frame, to: (node: number) => number | undefined): Frame =>
  !Object.values(frame.actions).some(isTold) ? frame : Object.freeze({
    ...frame, actions: Object.freeze(Object.fromEntries(Object.entries(frame.actions).map(([action, entry]) =>
      [action, isTold(entry) ? renumbered(entry, to) : entry])))
  })
