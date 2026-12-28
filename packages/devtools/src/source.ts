/** How a development tool reads a source: its host, its sessions and its tick. */
import type { Node } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import type { Lines } from "./Collisions.js"

export type Host = Inspect.Host
export type Simulation = Inspect.Simulation
export type Source = Inspect.Source

/** A host, when the source is one. A bare session has no page, no views and no clock of its own. */
export const hostOf = (source: Source): Host | undefined => "page" in source ? source : undefined

/** What to call a game: the class of the root node of a page, or the name of the program that a bare session runs. */
export const nameOf = (source: Source): string => "page" in source ? source.page.root.kind.key : source.program.name

/** Ticks a second. A page says its own, and so does a session unless the option says otherwise. */
export const hzOf = (source: Source, hz?: number): number =>
  "page" in source ? source.clock.hz : hz ?? Inspect.hz(source)

/** The sessions this machine runs, by the path of the node that holds each. A bare session is at the empty path. */
export function sessionsOf(source: Source): ReadonlyMap<string, Simulation> {
  if (!("page" in source)) return new Map([["", source]])
  return new Map([...source.page.sessions].flatMap(([at, { running }]) => running ? [[at, running] as const] : []))
}

/** The tick a tool counts in: the page's own, or the session's when it runs alone. */
export const tickOf = (source: Source): number => "page" in source ? source.page.tick : source.state.tick

/** The solvers of a commit or of a page, each as a flat list of line endpoints. */
export const linesOf = (of: Node.View<unknown> | Inspect.Page): readonly Lines[] =>
  Inspect.metrics(of).physics.map(solver => ({ dimension: solver.dimension, vertices: solver.lines() }))
