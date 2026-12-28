/**
 * What a development tool reads of a running game. `@arcadekit/devtools` is built on this module alone.
 *
 * A tool provides `Sources` to hear of every game that a `Browser` host runs. It watches a game through the probe of
 * its sessions and the clock of its page, so a game that nobody watches pays nothing. What it reads never changes the
 * game.
 */
import * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import { CurrentLoggers } from "effect/References"
import { checkpoint as checkpointFormat } from "../internal/formats.js"
import * as Checkpoint from "../internal/kernel/checkpoint.js"
import { type Program, program as compile } from "../internal/kernel/program.js"
import type { State } from "../internal/kernel/records.js"
import { type Inside, inspected, type Inspected, type Metrics, metricsOf, placeOf } from "../internal/node/look.js"
import { Current, type Saved, View } from "../internal/node/tree.js"
import type { Page, Simulation } from "../internal/sources.js"
import type { Inspection } from "../internal/world.js"
import { decode, over, type Recording } from "../replay/recording.js"

export { type Controls, type Held, type Host, install, type Leave, type Page, type Simulation, type Source, Sources } from "../internal/sources.js"
export type { Probe, SystemClock } from "../internal/kernel/records.js"
export type { Cell, Inside, Inspected, Metrics } from "../internal/node/look.js"
export type { Geometry, Inspection } from "../internal/world.js"

const treeOf = (of: View<unknown> | Page) => of instanceof View ? of.tree.lease(of) : of.tree

/**
 * The nodes of a commit or of a page, and what each holds. A game stands at its newest commit, so an older one is
 * restored in a second tree of it. Ask only for a commit that is shown.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Inspect } from "arcadekit/inspect"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const cells = Effect.gen(function*() {
 *   const session = yield* Session.run(Node.simulation(Counter))
 *   yield* session.tick()
 *   const [counter] = Inspect.nodes(session.state.game)
 *   return counter?.state
 * })
 * ```
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export const nodes = (of: View<unknown> | Page): readonly Inspected[] => inspected(treeOf(of))

/**
 * How many nodes and entities a commit or a page holds, the memory of its worlds, and the geometry of its solvers.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export const metrics = (of: View<unknown> | Page): Metrics => metricsOf(treeOf(of))

/**
 * One entity of the world that a node holds, with the resources and the systems of the world. It is the first entity
 * without an index. A world that a tool cannot look into has nothing.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export const world = ({ plan, view }: Inside, entity?: number): Inspection | undefined =>
  plan["~arcadekit/World"].inspect?.(view, entity)

/**
 * Ticks a second of a session. A page says so with its clock.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export const hz = ({ state }: Simulation): number => Math.round(1000 / state.game.image.dt) / 1000

/** The node whose code a fiber runs. */
export interface Origin {
  /** What `homeOf` gives for the page or the session of the node. */
  readonly home: object
  readonly id: number
  /** The path that `nodes` has for it. */
  readonly path: string
  readonly type: string
  /** The tick of that page or session, by its own count. */
  readonly tick: number
  /** Whether the node is only made again, for a commit of the past. What it does then, it has done before. */
  readonly again: boolean
}

/**
 * Which node something comes from, by the context of the fiber that did it. A logger gets that fiber with each entry. What
 * no node did has no origin, such as the message of a host.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export function originOf(context: Context.Context<never>): Origin | undefined {
  const node = Context.getOrUndefined(context as Context.Context<Current>, Current)
  if (node === undefined) return undefined
  const { id, kind, tree } = node
  return { home: tree, id, path: placeOf(node), type: kind.key, tick: tree.tick, again: tree.copy || tree.restoring }
}

/**
 * The same object as long as a page or a session lives, to tell by the `home` of an origin which of them it is from.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export const homeOf = (of: Page | Simulation): object => "tree" in of ? of.tree : of.state.game.tree

/** A node that came or went. */
export interface Moved {
  readonly type: string
  readonly path: string
}

/**
 * The nodes that came and went between two commits of one session. Commits share what did not change, so a part of the
 * tree that is the same object in both is skipped, and no tree has to go back to either of them.
 *
 * @category Reading
 * @since 1.0.0-alpha.3
 */
export function moved(from: State, to: State): { readonly came: readonly Moved[]; readonly gone: readonly Moved[] } {
  const came: Moved[] = [], gone: Moved[] = []
  const pathOf = (above: string, { id, name }: Saved) => above + (name === "#" ? id : name)
  const all = (node: Saved, above: string, into: Moved[]) => {
    const path = pathOf(above, node)
    into.push({ type: node.type, path })
    for (const child of node.children) all(child, path + "/", into)
  }
  const compare = (old: Saved, node: Saved, above: string) => {
    if (old === node) return
    const path = pathOf(above, node) + "/"
    const had = new Map(old.children.map(child => [child.id, child]))
    for (const child of node.children) {
      const before = had.get(child.id)
      had.delete(child.id)
      if (before) compare(before, child, path)
      else all(child, path, came)
    }
    for (const child of had.values()) all(child, path, gone)
  }
  compare(from.game.image.root, to.game.image.root, "")
  return { came, gone }
}

/**
 * Write one commit of a session down, as `checkpoint` of the session does for its newest one.
 *
 * @category Files
 * @since 1.0.0-alpha.3
 */
export const save = ({ program }: Simulation, commit: State): string => Checkpoint.save(program, commit)

/** A text is no checkpoint and no recording of this game, or a tick of it cannot be computed again. */
export class InvalidFile extends Data.TaggedError("InvalidFile")<{ readonly cause: unknown }> {
  override get message() {
    return this.cause instanceof Error ? this.cause.message : String(this.cause)
  }
}

/** A checkpoint or a recording that was read back, to look at beside the game. */
export interface Opened {
  readonly _tag: "Checkpoint" | "Recording"
  readonly first: number
  readonly last: number
  /** The commit of one of its ticks. A recording computes it again from the nearest checkpoint in it. */
  readonly state: (tick: number) => Effect.Effect<State, InvalidFile>
}

const fails = (cause: unknown) => new InvalidFile({ cause })

function recorded(program: Program, recording: Recording): Opened {
  let known: State | undefined
  return {
    _tag: "Recording", first: recording.start, last: recording.start + recording.ticks.length,
    state: tick => Effect.suspend(() => known?.tick === tick ? Effect.succeed(known) :
      over(program, recording, { at: tick, seek: true }).pipe(
        Effect.map(({ state }) => known = state),
        Effect.mapError(() => fails(new Error("Cannot replay tick " + tick)))
      ))
  }
}

/**
 * Read a checkpoint or a recording of the game that a session runs. The session itself stays where it is. What the nodes
 * log while the file is read goes nowhere, because it is not that session which logs it.
 *
 * @category Files
 * @since 1.0.0-alpha.3
 */
export const open = (session: Simulation, text: string): Effect.Effect<Opened, InvalidFile> =>
  Effect.gen(function*() {
    const { game, props, services } = session.program
    const program = compile(game, {
      services: Context.add(services, CurrentLoggers, new Set()), props, dt: session.state.game.image.dt
    })
    const parsed: unknown = yield* Effect.try({ try: () => JSON.parse(text), catch: fails })
    const format = typeof parsed === "object" && parsed !== null && "format" in parsed ? parsed.format : undefined
    if (format === checkpointFormat) {
      const state = yield* Effect.try({ try: () => Checkpoint.load(program, text), catch: fails })
      return { _tag: "Checkpoint", first: state.tick, last: state.tick, state: () => Effect.succeed(state) }
    }
    const recording = yield* Effect.mapError(decode(text), () => fails(new Error("Not a checkpoint or a recording")))
    return recorded(program, recording)
  })
