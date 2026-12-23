/**
 * What a development tool reads of a running game: one session, or a whole host with the sessions under it.
 *
 * These are narrower than `Session.Running` and `Screen.Handle` on purpose. A tool never ticks the game and never
 * sees its error or requirement types, so neither appears here, and one function serves both shapes.
 */
import type { Clock } from "../browser/Browser.js"
import type { Program } from "../internal/kernel/program.js"
import type { Link, Live, Model, Probe, Seat, State, Timer } from "../internal/kernel/records.js"
import type { Plan as WorldPlan } from "../internal/world.js"
import type { Commits } from "../internal/kernel/local.js"
import type { Snapshot } from "../internal/kernel/screen.js"
import type { Progress } from "../internal/kernel/timeline.js"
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

/** One running local tree, with the sessions its nodes selected. */
export interface Tree {
  readonly state: State
  readonly watch: (open: (() => Probe | undefined) | undefined) => void
  readonly snapshots: (past?: Commits) => ReadonlyMap<string, Snapshot>
  readonly nodes: (state: State) => readonly Live[]
  readonly sessions: ReadonlyMap<string, Simulation>
  readonly links: ReadonlyMap<string, Link>
  readonly seats: readonly Seat[]
}

/** A mounted host: the tree it runs and the clock it runs it on. `Browser.attach` answers with one. */
export interface Host {
  readonly shell: Tree
  readonly clock: Clock
}

/**
 * What a tool watches. A `Session.Running` and a `Screen.Handle` both fit, so the same tool follows a session a test
 * steps by hand and a whole page.
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export type Source = Simulation | Host

/** A host, when the source is one. A bare session has no tree, no views and no clock of its own. */
export const hostOf = (source: Source): Host | undefined => "shell" in source ? source : undefined

/** The sessions a source holds, by the path of the node that selected each. A bare session is at the empty path. */
export function sessionsOf(source: Source): ReadonlyMap<string, Simulation> {
  const host = hostOf(source)
  return host === undefined ? new Map([["", source as Simulation]]) : host.shell.sessions
}

/** The tick a tool counts in: the host's own, or the session's when it runs alone. */
export const tickOf = (source: Source): number => {
  const host = hostOf(source)
  return host === undefined ? (source as Simulation).state.tick : host.shell.state.tick
}

/** One node of a retained commit, with everything the commit derives again: its logic, props and world. */
export interface Shown {
  /** The session it belongs to, by the path of the node that selected it. The local tree is the empty path. */
  readonly at: string
  readonly path: string
  readonly name: string
  readonly key: string | null
  readonly mounted: number
  readonly tier: "local" | "simulation"
  readonly model: unknown
  readonly props: Model
  readonly timers: readonly Timer[]
  readonly random: number
  readonly world: unknown
  readonly plan: WorldPlan | undefined
  /** How the session this node selected stands with its room, when it selected one. */
  readonly link: Link | undefined
}

const shownOf = (at: string, tier: Shown["tier"], live: Live, link?: Link): Shown => ({
  at,
  tier,
  path: live.node.path,
  name: live.scene.name,
  key: live.node.key,
  mounted: live.node.mounted,
  model: live.node.model,
  props: live.props,
  timers: live.node.timers,
  random: live.node.random,
  world: live.node.world,
  plan: live.scene.world,
  link
})

/**
 * Every node of one retained set of commits, local tree first and then each session, in tree order.
 *
 * A node of a session's simulation appears once, under that session. The session node of the local tree is the
 * simulation's root seen from above, so it is left out and its link is carried onto the root instead.
 */
export function nodesAt(source: Source, commits: ReadonlyMap<string, State>): readonly Shown[] {
  const host = hostOf(source)
  const shown: Shown[] = []
  const local = commits.get("")
  if (host !== undefined && local !== undefined) {
    for (const live of host.shell.nodes(local)) {
      if (live.remote !== undefined || live.session !== undefined) continue
      shown.push(shownOf("", "local", live))
    }
  }
  for (const [at, session] of sessionsOf(source)) {
    const state = commits.get(at)
    if (state === undefined) continue
    const link = host?.shell.links.get(at)
    for (const live of session.program.nodes(state)) {
      shown.push(shownOf(at, "simulation", live, live.parent === undefined ? link : undefined))
    }
  }
  return shown
}

/** The nodes of one commit of a program, for a checkpoint or a replay the panel opened from a file. */
export function nodesOf(at: string, program: Program, state: State): readonly Shown[] {
  return program.nodes(state).map(live => shownOf(at, "simulation", live))
}
