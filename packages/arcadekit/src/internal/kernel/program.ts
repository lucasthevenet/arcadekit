/**
 * A game as a pure function from one commit and what enters a tick to the next commit. A session, a replay, a host and a
 * test all drive this one function, so none of them can run the game in a way of its own.
 */
import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { freeze } from "../data.js"
import { NodeFailed } from "../errors.js"
import { type Geometry, refuse, type Shelf } from "../geometry.js"
import { isPress, isTold, level, momentOf } from "../input.js"
import { jsonOf, textOf } from "../json.js"
import { readSaid } from "../said.js"
import { type Image, opened, parse, type Run, type Tree, View } from "../node/tree.js"
import { checkOf } from "./checks.js"
import { type Compiled, compiledOf, crowd, type Game, type Shape, stepOf } from "./game.js"
import { type Member, place, type Placed } from "./players.js"
import { draw, type Fact, hash, type Input, type Probe, type State } from "./records.js"

export interface Options {
  /** What the program that opens the game was given. Its nodes find the solver of their physics here. */
  readonly services: Context.Context<never>
  /** Seconds a tick stands for. */
  readonly dt?: number
  readonly props?: unknown
}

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

export function program(game: Game<Shape, unknown>, { services, dt: clock, props = {} }: Options) {
  const dt = stepOf(game, clock)
  const compiled: Compiled = compiledOf(game)
  const { kind, actions, plays, globals, emits, accepts, shows } = compiled, solo = compiled.players === 1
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

  /** What the players did, by member and then in the order in which they did it. */
  function eventsOf(players: readonly Placed[], frames: Input["frames"]) {
    const events: { player: string; action: string; data?: unknown }[] = []
    for (const { id: player } of players) {
      for (const [action, entry] of Object.entries(frames[player]?.actions ?? {})) {
        if (actions.has(action)) {
          if (isPress(entry) && entry.pressed) events.push({ player, action, ...momentOf(entry) })
          continue
        }
        const message = plays.get(action)
        if (!message || !isTold(entry)) continue
        for (const data of entry) {
          const read = attempt(() => readSaid(message, data))
          if (read) events.push({ player, action, data: read.of })
        }
      }
    }
    return events
  }

  const commit = (tree: Tree, players: readonly Placed[], seed: number, last?: State): State => {
    const view = tree.at = new View<unknown>(tree, tree.save(), undefined, tree.echoes)
    const roster = last?.players === players ? last.roster : Object.freeze(players.map(({ id }) => id))
    return Object.freeze({ tick: tree.tick, seed, players, roster, game: view, model: model(view, last?.model) })
  }

  /** What the nodes of a match draw from. Two games with one seed draw other numbers. */
  const luck = (seed: number) => Math.floor(draw((seed ^ hash(game.name)) >>> 0)[0] * 2 ** 32)

  return {
    game,
    compiled,
    name: game.name,
    services,
    props,
    /** The commit before the first tick. Whoever is there at the start joins the tree in that tick. */
    start(players: readonly Member[], seed = 1): State {
      crowd(game, players.length)
      const tree = opened(kind, props, services, { dt, globals, actions, plays, solo, tick: 0, random: luck(seed) })
      return commit(tree, place([], players), seed)
    },
    tick(state: State, { players: now, frames, told: notes = [] }: Input, probe: Probe = {}): State {
      crowd(game, now.length)
      const tree = forward(state.game), players = place(state.players, now)
      const told: Run[] = []
      for (const { tag, body } of notes) {
        const message = accepts.get(tag)
        const read = message && attempt(() => freeze(jsonOf(message, "ignore").decode(body)))
        if (message && read) told.push(Effect.suspend(() => tree.channel(`told/${message.tag}`).tell(read.of)))
      }
      const said: Fact[] = []
      tree.run({
        tick: state.tick + 1, players, frames, timer: probe.timing,
        read: frames => ({
          events: eventsOf(players, frames),
          level: (player, action) => actions.has(action) ? level(frames[player]?.actions[action]) : 0
        }),
        done: probe.input && (({ events }) => {
          for (const { player, action, data } of events) probe.input!(player, action, data)
        }),
        announce(message) {
          if (!emits.has(message._tag)) throw new TypeError(`${game.name} does not list ${message._tag} in emits`)
          refuse(message._tag, message)
          said.push(Object.freeze({ tag: message._tag, message: freeze(message) }))
        }
      }, Effect.forEach(told, tell => tell, { discard: true }))
      const next = commit(tree, players, state.seed, state)
      for (const fact of said) probe.emitted?.(fact)
      return next
    },
    /** The tree of a commit as JSON, which only names the geometry in it. */
    encode: ({ game: view }: State): Image => view.tree.lease(view).encode(),
    /** The geometry that has to come along with what `encode` wrote. */
    geometry: ({ game: view }: State, written: Image): readonly Geometry[] => view.tree.lease(view).geometry(written),
    /** Read a tree that `encode` wrote. `shelf` has what came along, if the tree names any geometry. */
    decode(data: unknown, players: readonly Placed[], seed: number, shelf?: Shelf): State {
      const tree = parse(data), { root } = tree
      stepOf(game, tree.dt)
      shelf?.equip(root.props, root.name)
      const live = opened(kind, kind.props ? jsonOf(kind.props).decode(root.props) : root.props, services, {
        dt: tree.dt, globals, actions, plays, solo, again: true, ...root.born!
      })
      live.restore(tree, true, shelf)
      return commit(live, freeze([...players]), seed)
    },
    /** A commit as text, for comparing two runs of one tick. */
    compare: ({ game: view }: State): string => textOf(view.tree.lease(view).encode())
  }
}

export type Program = ReturnType<typeof program>
