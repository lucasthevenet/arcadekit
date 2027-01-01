/**
 * A game as a pure function from one commit and what enters a tick to the next commit. A session, a replay, a host and a
 * test all drive this one function, so none of them can run the game in a way of its own.
 */
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import { freeze } from "../data.js"
import { NodeFailed, unknown } from "../errors.js"
import { type Geometry, refuse, type Shelf } from "../geometry.js"
import { isPress, isTold, level, momentOf, restOf } from "../input.js"
import { jsonOf, textOf } from "../json.js"
import { readSaid } from "../said.js"
import { Askers } from "../node/askers.js"
import { Elsewhere } from "../node/known.js"
import { counted } from "../node/source.js"
import { type Beat, type Image, opened, parse, type Run, type Tree, View } from "../node/tree.js"
import { unguessable } from "../node/unguessable.js"
import { checkOf } from "./checks.js"
import { type Compiled, compiledOf, crowd, type Game, type Shape, stepOf } from "./game.js"
import type { Frame } from "../../input/frame.js"
import { type Member, place, type Placed } from "./players.js"
import { fresh, type Seed, secretOf } from "../secret.js"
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

/** What a page knows of the tick that it thinks comes next. */
export interface Ahead {
  readonly players: readonly Placed[]
  /** What the players of this machine do, and what the room tells of the others. */
  readonly frames: Readonly<Record<string, Frame>>
  /** Whether the controls of this player are worked on this machine. */
  readonly works: (player: string) => boolean
  /** What this machine remembers of the bots whose buttons it is not told. */
  readonly downs: Beat["downs"]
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
  const { authority, kind, actions, plays, globals, emits, accepts, shows, shares } = compiled, solo = compiled.players === 1
  const sharing: ReadonlySet<string> = new Set(shares.map(({ id }) => id))
  /** Who asks how players steer, for each tree that runs the whole game. */
  const askers = new WeakMap<Tree, Askers>()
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

  /** What a player holds of an action: nothing that was done once, such as a press or a turn of a wheel. */
  const holds = (frame: Frame | undefined, id: string): number => {
    const entry = frame?.actions[id]
    return isPress(entry) ? Number(entry.held) : frame ? restOf(frame, id) : 0
  }
  /**
   * How players steer, as their nodes hear it. An action that something holds back is not held for them, and one that
   * nobody asked for in this tick is as it was.
   */
  const steering = (tree: Tree, players: readonly Placed[], frames: Input["frames"], last: State["held"]): NonNullable<State["held"]> =>
    new Map(players.flatMap(({ id }) => {
      const asked = askers.get(tree)?.of(id)
      return asked ? [[id, Object.freeze({
        by: asked.by, now: Object.freeze(shares.map((action, at) => {
          const hears = asked.heard.get(action.id)
          return hears === undefined ? last?.get(id)?.now[at] ?? 0 : hears ? holds(frames[id], action.id) : 0
        }))
      })] as const] : []
    }))

  const commit = (tree: Tree, players: readonly Placed[], seed: Seed, last?: State, frames: Input["frames"] = {}): State => {
    const view = tree.at = new View<unknown>(tree, tree.save(), undefined, tree.echoes)
    const roster = last?.players === players ? last.roster : Object.freeze(players.map(({ id }) => id))
    return Object.freeze({
      tick: tree.tick, seed, players, roster, game: view, model: model(view, last?.model),
      ...(shares.length > 0 && { held: steering(tree, players, frames, last?.held) })
    })
  }

  /** What the trees of a game that can keep something from a player are given. */
  const secretly = (seed: Seed) => ({ random: 0, sourceOf: unguessable(secretOf(game.name, seed)), hides: new Map<string, boolean>() })
  /** What the tree of a match is given for its random numbers and the ids of its nodes. */
  function luck(seed: Seed) {
    if (authority) return secretly(seed)
    if (typeof seed === "string") throw new TypeError(`${game.name} is a game without \`authority: "server"\`, so its seed is a number`)
    return { random: Math.floor(draw((seed ^ hash(game.name)) >>> 0)[0] * 2 ** 32), sourceOf: counted }
  }

  return {
    game,
    compiled,
    name: game.name,
    services,
    props,
    /** The commit before the first tick. Whoever is there at the start joins the tree in that tick. */
    start(players: readonly Member[], seed: Seed = 1): State {
      crowd(game, players.length)
      const tree = opened(kind, props, services, { dt, globals, actions, plays, solo, tick: 0, ...luck(seed) })
      return commit(tree, place([], players), seed)
    },
    /** The root alone, for a machine that is told the rest. Its numbers are its own, so none says anything about the match. */
    part(props: unknown, tick: number): Tree {
      return opened(kind, kind.props ? jsonOf(kind.props).decode(props) : freeze(props), Context.add(services, Elsewhere, true), {
        dt, globals, actions, plays, solo, again: true, part: true, steps: false, tick, ...secretly(fresh())
      })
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
      const said: Fact[] = [], asking = sharing.size > 0 ? askers.get(tree) ?? new Askers(sharing) : undefined
      if (asking) {
        askers.set(tree, asking)
        asking.begin(players)
      }
      // Bots work the controls too, so what counts is what was read last.
      let done = frames
      tree.run({
        tick: state.tick + 1, players, frames, timer: probe.timing,
        asked: asking && ((node, player, action, hears) => asking.ask(node, player, action, hears)),
        read(frames) {
          done = frames
          return {
            events: eventsOf(players, frames),
            level: (player, action) => actions.has(action) ? level(frames[player]?.actions[action]) : 0
          }
        },
        done: probe.input && (({ events }) => {
          for (const { player, action, data } of events) probe.input!(player, action, data)
        }),
        announce(message, from) {
          if (!emits.has(message._tag)) throw new TypeError(`${game.name} does not list ${message._tag} in emits`)
          refuse(message._tag, message)
          said.push(Object.freeze({ tag: message._tag, message: freeze(message), ...(authority && { from }) }))
        }
      }, Effect.forEach(told, tell => tell, { discard: true }))
      const next = commit(tree, players, state.seed, state, done)
      for (const fact of said) probe.emitted?.(fact)
      return next
    },
    /** How another player steers, as a frame: what the room tells of the actions that the game `shares`. */
    steering: (now: readonly number[]): Frame => Object.freeze({
      actions: Object.freeze(Object.fromEntries(shares.map(({ id, control }, at) =>
        [id, control._tag === "Button" ? { held: now[at] === 1, pressed: false } : now[at] ?? 0]))),
      groups: []
    }),
    /**
     * The tick after a commit of a part of the game, as a page thinks it goes. What asks for something that the page does
     * not know is left to the room.
     */
    ahead(view: View<unknown>, { players, frames, works, downs }: Ahead): View<unknown> {
      const tree = forward(view)
      tree.run({
        tick: tree.tick + 1, players, frames, works, downs, undoes: true,
        read: frames => ({
          events: eventsOf(players, frames),
          level(player, action) {
            if (!works(player) && !(frames[player] && sharing.has(action))) throw unknown
            return actions.has(action) ? level(frames[player]?.actions[action]) : 0
          }
        }),
        // A message is heard once the room has told of it.
        announce() {}
      }, Effect.void)
      return tree.at = new View<unknown>(tree, tree.save(), undefined, tree.echoes)
    },
    /** The tree of a commit as JSON, which only names the geometry in it. */
    encode: ({ game: view }: State): Image => view.tree.lease(view).encode(),
    /** The geometry that has to come along with what `encode` wrote. */
    geometry: ({ game: view }: State, written: Image): readonly Geometry[] => view.tree.lease(view).geometry(written),
    /** Read a tree that `encode` wrote. `shelf` has what came along, if the tree names any geometry. */
    decode(data: unknown, players: readonly Placed[], seed: Seed, shelf?: Shelf): State {
      const tree = parse(data), { root } = tree
      stepOf(game, tree.dt)
      shelf?.equip(root.props, root.name)
      const live = opened(kind, kind.props ? jsonOf(kind.props).decode(root.props) : root.props, services, {
        dt: tree.dt, globals, actions, plays, solo, again: true, ...luck(seed), ...root.born!
      })
      live.restore(tree, true, shelf)
      return commit(live, freeze([...players]), seed)
    },
    /** A commit as text, for comparing two runs of one tick. */
    compare: ({ game: view }: State): string => textOf(view.tree.lease(view).encode())
  }
}

export type Program = ReturnType<typeof program>
