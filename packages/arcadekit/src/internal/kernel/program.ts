/**
 * A game as a pure function from one commit and what enters a tick to the next commit. A session, a replay, a host and a
 * test all drive this one function, so none of them can run the game in a way of its own.
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { freeze } from "../data.js"
import { NodeFailed } from "../errors.js"
import { isChosen, isPress, level } from "../input.js"
import { jsonOf, textOf } from "../json.js"
import { inspected, metricsOf, type Metrics } from "../node/look.js"
import { opened, parse, type Run, type Tree, View } from "../node/tree.js"
import { checkOf } from "./checks.js"
import { type Compiled, compiledOf, type Game, type Shape } from "./game.js"
import { draw, type Fact, hash, type Input, type Note, type Probe, type State } from "./records.js"

export interface Options {
  /** What the program that opens the game was given. Its nodes find the solver of their physics here. */
  readonly services: Context.Context<never>
  /** Seconds a tick stands for. */
  readonly dt?: number
  readonly props?: unknown
}

const isNote = (value: unknown): value is Note =>
  typeof value === "object" && value !== null && "tag" in value && typeof value.tag === "string"

/** What came from outside, or nothing when it does not fit its schema. A damaged packet ends no match. */
const attempt = <A>(read: () => A): { readonly of: A } | undefined => {
  try {
    return { of: read() }
  } catch {
    return undefined
  }
}

/** Go to the tree of a commit, to take it one tick on. Nothing is saved until that tick is over. */
function forward(view: View<unknown>): Tree {
  const { tree } = view
  const there = tree.at === view
  tree.at = undefined
  if (!there) tree.restore(view.image)
  return tree
}

export function program(game: Game<Shape, unknown>, { services, dt = 1 / 60, props = {} }: Options) {
  const compiled: Compiled = compiledOf(game)
  const { kind, actions, globals, emits, accepts, shows } = compiled
  const lists = { actions, emits }
  const fits = shows && checkOf(shows.model)

  /** What the game shows at a commit. It is held to its schema, because a machine that does not run the game trusts it. */
  function model(view: View<unknown>, last?: unknown): unknown {
    if (!shows) return undefined
    const now = freeze(view.read(shows.read as never))
    try {
      fits!(now, last)
    } catch (cause) {
      throw new NodeFailed({ node: game.name, cause })
    }
    return now
  }

  const commit = (tree: Tree, roster: readonly string[], seed: number, last?: State): State => {
    const view = tree.at = new View<unknown>(tree, tree.save(), undefined, tree.echoes)
    return Object.freeze({ tick: tree.tick, seed, roster, game: view, model: model(view, last?.model) })
  }

  return {
    game,
    compiled,
    name: game.name,
    services,
    props,
    start(roster: readonly string[], seed = 1): State {
      const random = Math.floor(draw((seed ^ hash(game.name)) >>> 0)[0] * 2 ** 32)
      const tree = opened(kind, props, services, { dt, globals, lists, tick: 0, random })
      return commit(tree, freeze([...roster]), seed)
    },
    tick(state: State, { roster, frames, authority }: Input, probe: Probe = {}): State {
      const tree = forward(state.game)
      const told: Run[] = []
      const speaking = authority ?? roster[0]
      for (const note of speaking === undefined ? [] : frames[speaking]?.messages ?? []) {
        const message = isNote(note) ? accepts.get(note.tag) : undefined
        const read = message && attempt(() => freeze(jsonOf(message, "ignore").decode((note as unknown as Note).body)))
        if (message && read) told.push(Effect.suspend(() => tree.channel(`told/${message.tag}`).tell(read.of)))
      }
      const events: { player: string; action: string; data?: unknown }[] = []
      for (const player of roster) {
        for (const [action, entry] of Object.entries(frames[player]?.actions ?? {})) {
          if (!actions.has(action)) continue
          const decode = actions.get(action)
          if (decode === undefined) {
            if (isPress(entry) && entry.pressed) events.push({ player, action })
          } else if (isChosen(entry)) {
            for (const data of entry) {
              const read = attempt(() => decode(data))
              if (read) events.push({ player, action, data: read.of })
            }
          }
        }
      }
      if (probe.input) for (const { player, action, data } of events) probe.input(player, action, data)
      const said: Fact[] = []
      tree.run({
        tick: state.tick + 1, roster, frames, events, timer: probe.timing,
        level: (player, action) => actions.has(action) ? level(frames[player]?.actions[action]) : 0,
        announce(message) {
          if (!emits.has(message._tag)) throw new TypeError(`${game.name} does not list ${message._tag} in emits`)
          said.push(Object.freeze({ tag: message._tag, message: freeze(message) }))
        }
      }, Effect.forEach(told, tell => tell, { discard: true }))
      const next = commit(tree, roster, state.seed, state)
      for (const fact of said) probe.emitted?.(fact)
      return next
    },
    /** The tree of a commit as JSON. */
    encode: ({ game: view }: State): unknown => view.tree.lease(view).encode(),
    /** Read a tree that `encode` wrote. */
    decode(data: unknown, roster: readonly string[], seed: number): State {
      const tree = parse(data), { root } = tree
      const live = opened(kind, kind.props ? jsonOf(kind.props).decode(root.props) : root.props, services, {
        dt: tree.dt, globals, lists, ...root.born!
      })
      live.restore(tree, true)
      return commit(live, freeze([...roster]), seed)
    },
    /** A commit as text, for comparing two runs of one tick. */
    compare: ({ game: view }: State): string => textOf(view.tree.lease(view).encode()),
    /** How much the commit holds. */
    metrics: ({ game: view }: State): Metrics => metricsOf(view.tree.lease(view)),
    /** Its nodes and what they hold, for a tool. */
    inspect: ({ game: view }: State) => inspected(view.tree.lease(view))
  }
}

export type Program = ReturnType<typeof program>
