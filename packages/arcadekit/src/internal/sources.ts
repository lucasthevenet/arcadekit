/**
 * The running games of a program, for the development tools around it.
 *
 * A game is narrower here than `Session.Running` and `Browser.Handle` on purpose. A tool never ticks the game and never
 * sees its error or requirement types, so neither appears here, and one function serves both shapes.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Exit from "effect/Exit"
import type * as Logger from "effect/Logger"
import { CurrentLoggers } from "effect/References"
import type * as Scope from "effect/Scope"
import type { Clock } from "../browser/Browser.js"
import type { Action, LevelOf } from "../input/actions.js"
import type { Hold } from "../input/sampler.js"
import type { FromPlayer, Sent } from "../Message.js"
import type { Recording } from "../replay/recording.js"
import type { Program } from "./kernel/program.js"
import type { Link, Probe, State, SystemClock } from "./kernel/records.js"
import type { Progress } from "./kernel/timeline.js"
import type { Live, Tree } from "./node/tree.js"

/** One running session: its commits, its clock boundary and the two things it can export. */
export interface Simulation {
  readonly program: Program
  readonly state: State
  readonly confirmed: State
  readonly progress: () => Progress
  readonly watch: (open: () => Probe | undefined) => () => void
  readonly checkpoint: () => string
  readonly recording: () => Recording | undefined
}

/** A session that a node of a page holds. */
export interface Held {
  readonly name: string
  readonly link: Link
  /** Nothing while the room is silent, and nothing for a match that another machine runs. */
  readonly running: Simulation | undefined
  /** The messages that it takes from a player, by tag. */
  readonly accepts: ReadonlyMap<string, FromPlayer>
}

/** One running page: a tree of nodes that belongs to this machine and keeps no past, and the sessions in it. */
export interface Page {
  readonly tree: Tree
  /** The node that the program gave. */
  readonly root: Live
  readonly tick: number
  /** By the path of the node that holds each. */
  readonly sessions: ReadonlyMap<string, Held>
  readonly watch: (timer: () => SystemClock | undefined) => () => void
}

/**
 * What a tool does in the place of a person at this machine. It joins what the devices do before a node hears any of it, so
 * it is routed, recorded and rolled back like a key.
 */
export interface Controls {
  readonly seats: number
  /** Every action that the layers of the page have. */
  readonly actions: readonly Action[]
  /**
   * Hold an action from the next tick on, until `end`. It stays held when the window loses the focus. Several calls between
   * two ticks are of the same tick.
   */
  readonly hold: <const A extends Action>(seat: number, action: A, value?: LevelOf<A>) => Hold<LevelOf<A>>
  /** Send a message with the next tick, to each match that accepts it. */
  readonly tell: (seat: number, message: Sent) => void
}

/** A mounted page, the clock it runs on and its controls. `Browser.attach` answers with one. */
export interface Host {
  readonly page: Page
  readonly clock: Clock
  readonly controls: Controls
}

/**
 * What a tool watches. A `Session.Running` and a `Browser.Handle` both fit, so the same tool follows a session a test
 * steps by hand and a whole page.
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export type Source = Simulation | Host

/**
 * Where a host says that its game runs, and with the function it gets back, that the game is over. Nobody listens by
 * default, so a tool that follows games provides its own. It must not throw, because that would stop the game.
 */
export interface Sources {
  /** The name is what a tool calls the game, when that is not the class of the root node or the name of the program. */
  readonly register: (source: Source, name?: string) => Leave
  /** Hears what the games log, beside the loggers that the program has. */
  readonly logger?: Logger.Logger<unknown, void> | undefined
}

/** The game is over, and this is how it ended: an interruption when it was closed, or what broke it. */
export type Leave = (exit: Exit.Exit<unknown, unknown>) => void

/** The sources of a program are found here, because a bundler may load this module twice. */
const installed: unique symbol = Symbol.for("arcadekit/Inspect/Sources")
const slot = globalThis as { [installed]?: Sources | undefined }

export const Sources: Context.Reference<Sources> = Context.Reference<Sources>("arcadekit/Inspect/Sources", {
  defaultValue: () => ({
    register: (source, name) => slot[installed]?.register(source, name) ?? (() => {}),
    get logger() { return slot[installed]?.logger }
  })
})

/**
 * Give these sources to every game of the program that is not provided with others, for a tool that a development server
 * loads beside a program that does not know of it. It returns a function that takes them back.
 *
 * @category Models
 * @since 1.0.0-alpha.3
 */
export function install(sources: Sources): () => void {
  slot[installed] = sources
  return () => { if (slot[installed] === sources) slot[installed] = undefined }
}

/** Tell the tools of a game until the scope closes. */
export const registered = (source: Source, name?: string): Effect.Effect<void, never, Scope.Scope> =>
  Effect.flatMap(Sources, sources => Effect.asVoid(Effect.acquireRelease(
    Effect.sync(() => sources.register(source, name)), (leave, exit) => Effect.sync(() => leave(exit)))))

/** Let the tools hear what is logged in here, by the nodes of a game that is opened in it too. */
export const overheard = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.flatMap(Sources, ({ logger }) => logger === undefined ? effect
    : Effect.updateService(effect, CurrentLoggers, loggers => new Set([...loggers, logger])))
