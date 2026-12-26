/**
 * What a development tool reads of a running game: one session, or a whole page with the sessions its nodes hold.
 *
 * These are narrower than `Session.Running` and `Browser.Handle` on purpose. A tool never ticks the game and never
 * sees its error or requirement types, so neither appears here, and one function serves both shapes.
 */
import type { Clock } from "../browser/Browser.js"
import type { Program } from "../internal/kernel/program.js"
import type { Link, Probe, State, SystemClock } from "../internal/kernel/records.js"
import type { Progress } from "../internal/kernel/timeline.js"
import { inspected, type Inspected } from "../internal/node/look.js"
import type { Tree } from "../internal/node/tree.js"
import type { Recording } from "../replay/recording.js"

/** One running session: its commits, its clock boundary and the two things it can export. */
export interface Simulation {
  readonly program: Program
  readonly state: State
  readonly confirmed: State
  readonly progress: () => Progress
  readonly watch: (open: (() => Probe | undefined) | undefined) => void
  readonly checkpoint: () => string
  readonly recording: () => Recording | undefined
}

/** A session that a node of a page holds. */
export interface Held {
  readonly name: string
  readonly link: Link
  /** Nothing while the room is silent, and nothing for a match that another machine runs. */
  readonly running: Simulation | undefined
}

/** One running page: a tree of nodes that belongs to this machine and keeps no past, and the sessions in it. */
export interface Page {
  readonly tree: Tree
  readonly tick: number
  /** By the path of the node that holds each. */
  readonly sessions: ReadonlyMap<string, Held>
  readonly watch: (timer: (() => SystemClock | undefined) | undefined) => void
}

/** A mounted page and the clock it runs on. `Browser.attach` answers with one. */
export interface Host {
  readonly page: Page
  readonly clock: Clock
}

/**
 * What a tool watches. A `Session.Running` and a `Browser.Handle` both fit, so the same tool follows a session a test
 * steps by hand and a whole page.
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export type Source = Simulation | Host

/** A host, when the source is one. A bare session has no page, no views and no clock of its own. */
export const hostOf = (source: Source): Host | undefined => "page" in source ? source : undefined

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
