/** How a development tool reads a source: its host, its sessions, its tick and the nodes of a commit. */
import type { State } from "../internal/kernel/records.js"
import { inspected, type Inspected } from "../internal/node/look.js"
import type { Host, Simulation, Source } from "../internal/sources.js"

export type { Host, Simulation, Source }

/** A host, when the source is one. A bare session has no page, no views and no clock of its own. */
export const hostOf = (source: Source): Host | undefined => "page" in source ? source : undefined

/** What to call a game: the class of the root node of a page, or the name of the program that a bare session runs. */
export const nameOf = (source: Source): string => "page" in source ? source.name ?? source.page.root.kind.key : source.program.name

/** The sessions this machine runs, by the path of the node that holds each. A bare session is at the empty path. */
export function sessionsOf(source: Source): ReadonlyMap<string, Simulation> {
  if (!("page" in source)) return new Map([["", source]])
  return new Map([...source.page.sessions].flatMap(([at, { running }]) => running ? [[at, running] as const] : []))
}

/** The tick a tool counts in: the page's own, or the session's when it runs alone. */
export const tickOf = (source: Source): number => "page" in source ? source.page.tick : source.state.tick

/**
 * The nodes of one commit. The game is at its newest commit, so an older one is restored in a second tree of it. Ask
 * only for a commit that is shown.
 */
export const nodesOf = ({ game }: State): readonly Inspected[] => inspected(game.tree.lease(game))
