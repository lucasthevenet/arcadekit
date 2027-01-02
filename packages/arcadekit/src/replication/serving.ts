/**
 * Where the parts of a replica meet, on the machine that runs the game: a contract, how it is made of the game and how it is
 * sent. Nothing but `Room.open` and a page that plays at home needs what this makes.
 */
import { type Closed, compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { State } from "../internal/kernel/records.js"
import type { Current } from "../internal/node/tree.js"
import type { InMatch, InTick, Keeps, Settled } from "../Node.js"
import type { Info, Me } from "../Player.js"
import type { Showing, Shows } from "../server/showing.js"
import { type Any, asking } from "./contract.js"
import type { Viewer } from "./Interest.js"
import { type Exposed, exposing, type Implementation } from "./projection.js"
import { type Delivery, delivery, type Publisher } from "./publisher.js"
import { revealing } from "./revealing.js"
import { type AnyNode, sceneOf, type SceneOf } from "./scene.js"
import { streamOf } from "./wire.js"

/** What one viewer is sent of the commits of a match. */
export interface Eye extends Pick<Publisher, "stream" | "control"> {
  readonly snapshot: (state: State) => string | undefined
}
type Expose = (state: State, player: Info | null) => Exposed
interface Serving {
  readonly open: (match: string, player: string | null, see?: Expose) => Eye
  /** What one machine is shown: a view for each of its players, or that of a spectator. */
  readonly begin: (match: string) => Showing
}

function serving(
  delivery: { readonly open: (match: string, player: string | null) => Publisher }, machine: () => Expose
): Serving {
  const open: Serving["open"] = (match, player, expose = machine()) => {
    const { stream, control, snapshot } = delivery.open(match, player)
    return {
      stream, control,
      snapshot(state) {
        const found = state.players.find(({ id }) => id === player)
        // A player the match has not enrolled yet hears nothing. Their first snapshot is the first commit that holds them.
        if (player !== null && !found) return undefined
        const info = found ? { id: found.id, slot: found.slot } as Info : null
        return snapshot(state.tick, info?.slot, () => expose(state, info))
      }
    }
  }
  return {
    open,
    begin(match) {
      const see = machine(), sights = new Map<string | null, { readonly eye: Eye; shown: number }>()
      return {
        due(confirmed, players) {
          const eyes = players.length === 0 ? [null] : players
          for (const player of sights.keys()) if (!eyes.some(eye => eye === player)) sights.delete(player)
          return eyes.flatMap(player => {
            const sight = sights.get(player) ?? { eye: open(match, player, see), shown: 0 }
            sights.set(player, sight)
            if (sight.shown >= confirmed.tick) return []
            const packet = sight.eye.snapshot(confirmed)
            if (packet === undefined) return []
            sight.shown = confirmed.tick
            return [packet]
          })
        },
        hear(packet) {
          const stream = streamOf(packet)
          if (stream === undefined) return false
          // One of a player who has left is about nothing any more.
          for (const { eye } of sights.values()) if (eye.stream === stream) eye.control(packet)
          return true
        }
      }
    }
  }
}

/** A contract with a way to be made of this game. `Room.open` takes it as `shows`, and `Replica.add` in place of the contract. */
export interface Projection<out C extends Any, out G, out R = never> extends Shows<G, R> {
  readonly view: C
  /** How it is sent, as far as `deliver` has said. */
  readonly delivery: Delivery
  /** @internal */
  readonly machine: () => Expose
  /** @internal */
  readonly open: Serving["open"]
}

const projection = (game: Game<any, any>, view: Any, machine: () => Expose, how: Delivery): Projection<any, any, any> => {
  const { rate = 60 } = compiledOf(game), { open, begin } = serving(delivery(view, how, rate), machine)
  return Object.freeze({ game, view, machine, delivery: how, open, begin, name: asking(view), version: view.version })
}

const once = (expose: Expose) => () => expose

/**
 * PROTOTYPE: show a game to each player as far as `visible`, `owned` and `shared` in it say. What a page may know at all is
 * what the contract of its first node has.
 */
export const reveal = <C extends AnyNode, G extends Shape & { readonly root: Keeps<C> }, R>(game: Game<G, R>): Projection<SceneOf<C>, Game<G, R>> => {
  const { kind: { contract }, plays, actions } = compiledOf(game)
  if (!contract || !("members" in (contract as object))) throw new TypeError(`${game.name} is not made of a contract that says what it has`)
  const scene = sceneOf(contract as AnyNode)
  for (const { tag } of scene.accepts ?? []) if (!plays.has(tag)) throw new TypeError(`The contract of ${game.name} accepts ${tag}, and the game does not`)
  for (const { id } of Object.values(scene.input ?? {})) if (!actions.has(id)) throw new TypeError(`The contract of ${game.name} takes ${id}, and the game does not`)
  return projection(game, scene, revealing(scene), {}) as never
}

/** What is left to ask of the program, without what the commit that is read gives by itself. */
type Left<R> = Settled<Exclude<R, Current | InMatch | InTick | Viewer | Me>>

/**
 * Say how what a contract exposes is made of a game. Every part is asked with the root of the game and may see all of it, so
 * this is the one place that says what leaves the server. A part answers with a value or with an Effect, and the services
 * that it asks for are asked of whoever opens the room, or of the page that plays at home.
 *
 * `shared` and `entities.from` run once in a tick, and what they give is the same for everybody, so neither can ask who is
 * shown it. `owner` runs for each player, who is `Player.Me`. `interest` says which of the entities somebody gets.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Player } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Dice extends Node.Service<Dice>()("Dice", {
 *   make: Effect.gen(function*() {
 *     const rolled = yield* Node.state<readonly number[]>([3, 5])
 *     return { rolled: rolled.get }
 *   })
 * }) {}
 * const Game = Node.simulation(Dice, { players: 2 })
 *
 * class CupView extends Replica.Contract("Cup", { version: 1, shared: Schema.Int, owner: Schema.Int }) {}
 *
 * export const cup = Replica.implement(CupView, Game, {
 *   shared: ({ rolled }) => Effect.map(rolled, all => all.length),
 *   owner: ({ rolled }) => Effect.zipWith(rolled, Player.Me, (all, { slot }) => all[slot] ?? 0)
 * })
 * ```
 *
 * @category Rooms
 * @since 1.0.0-alpha.4
 */
export function implement<C extends Any, G extends Shape, R, X = never, RS = never, RO = never, RE = never, RI = never>(
  view: C, game: Game<G, R>, options: Implementation<C, G["root"], X, RS, RO, RE, RI> & Closed<Left<NoInfer<RS | RO | RE | RI>>>
): Projection<C, Game<G, R>, Left<RS | RO | RE | RI>> {
  return projection(game, view, once(exposing(view, options as never)), {})
}

/**
 * The same projection, sent in another way: how often, how much at most, and how many views the room remembers of a page.
 * What is not said stays as it was.
 *
 * @category Rooms
 * @since 1.0.0-alpha.4
 */
export const deliver = <C extends Any, G, R>(what: Projection<C, G, R>, how: Delivery): Projection<C, G, R> =>
  projection(what.game as never, what.view, what.machine, { ...what.delivery, ...how })
