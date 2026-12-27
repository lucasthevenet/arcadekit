import * as Effect from "effect/Effect"
import type * as Message from "./Message.js"
import { compiledOf, type Game, type Shape } from "./internal/kernel/game.js"

/** What a policy sees. A game holds no services, so the message is the whole context. */
export interface Occasion<M extends Message.Any> {
  readonly tick: number
  readonly message: M["Type"]
}

/** One message a game announces, handled on the authority of its session, in tick order. */
export interface Authority<E = never, R = never> {
  readonly game: string
  readonly tag: string
  readonly run: (occasion: { readonly tick: number; readonly message: unknown }) =>
    Effect.Effect<readonly { readonly _tag: string }[], E, R>
  /**
   * What to do with an answer larger than a packet has room for in any tick. The game is then not told. Without it the
   * answer is sent all the same, and it ends the match when the packet cannot hold it. Sizes are in characters.
   */
  readonly oversized?: (message: { readonly _tag: string }, size: number, limit: number) => Effect.Effect<void>
}

/**
 * Act on a message a game announced, once the tick it was announced in is confirmed. The handler runs only on the
 * authority. What it returns is told to the game on a later tick, where a node hears it with `Node.told`. The answer is
 * recorded with the match, so a replay never runs the policy.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Message, Node, Policy } from "arcadekit"
 *
 * class Won extends Message.make("Won", { lap: Schema.Int }) {}
 *
 * class Race extends Node.Service<Race>()("Race", {
 *   make: Effect.gen(function*() {
 *     yield* Node.after("10 seconds", Node.announce(new Won({ lap: 3 })))
 *     return {}
 *   })
 * }) {}
 * const Game = Node.simulation(Race, { emits: [Won] })
 *
 * export const report = Policy.onConfirmed(Game, Won, ({ message }) => Effect.as(Effect.log("lap", message.lap), []))
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function onConfirmed<S extends Shape, M extends Message.Any, E = never, R = never>(
  game: Game<S, unknown>, message: M & (M["Type"] extends S["sent"] ? unknown : never),
  handle: (occasion: Occasion<M>) => Effect.Effect<readonly S["heard"][], E, R>
): Authority<E, R> {
  if (compiledOf(game).emits.get(message.tag) !== message) {
    throw new TypeError(`${game.name} does not list ${message.tag} in emits`)
  }
  return Object.freeze({
    game: game.name, tag: message.tag,
    run: (occasion: { readonly tick: number; readonly message: unknown }) =>
      Effect.suspend(() => handle(occasion as Occasion<M>))
  })
}
