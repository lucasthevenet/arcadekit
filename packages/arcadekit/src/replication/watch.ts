import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Args, Closed, Game, ServicesOf, Shape } from "../internal/kernel/game.js"
import type { Current, Making } from "../internal/node/tree.js"
import { opening } from "../internal/page/opening.js"
import type { Deferred, OnPage } from "../Node.js"
import { Me } from "../Player.js"
import * as Session from "../Session.js"
import { looking } from "./look.js"
import type { Contract, View } from "./model.js"
import type { Projector } from "./session.js"

/** A match that a page sees only through a view of it. All of it is confirmed, so no rollback takes it back. */
export interface Watched<out S, out V, out O> extends Pick<Session.Match, "link" | "mine" | "tick" | "~arcadekit/Match"> {
  /** What the player of this branch may know. Nothing, while the room has not answered or once the link is lost. */
  readonly view: Effect.Effect<Option.Option<View<S, V, O>>, never, Me>
  /** One for each player of this machine, or that of a spectator. For a node that draws the whole screen. */
  readonly views: Effect.Effect<readonly View<S, V, O>[]>
  /** The first of `views`. */
  readonly model: Effect.Effect<Option.Option<View<S, V, O>>>
}

interface Looking {
  /** How many ticks ahead of the newest view this machine sends what its players do, so that it arrives in time. Eight by default. */
  readonly lead?: number
}

/**
 * Open a match that this page sees only through a view of `Replica.define`, such as a game with a hidden hand. `view` of
 * the match is what the player of a branch may know, and `views` are those of everybody at this machine.
 *
 * With the view alone the match has to be in a room, and this machine never holds its rules. With the projection, which
 * `project` makes, it can also be at home, which is where it is without `at`. The machine runs the game then, so a screen
 * for a room works for practice as well, and nothing is hidden from whoever owns the machine.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * const Standings = Replica.define({ name: "Standings", version: 1, shared: Schema.Int })
 *
 * export class Stand extends Node.Service<Stand>()("Stand", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Replica.watch("Match", Standings, { at: Session.room("harbor") })
 *     return { match }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const watch: {
  <S extends Shape, R, V1, V, O, Id extends string, P extends Session.Place = Session.Here, R2 = never>(
    name: string, view: Projector<Game<S, R>, V1, V, O, Id> & Closed<R>,
    ...options: Args<S, Session.Following<R2> & Looking & { readonly at?: P }>
  ): Effect.Effect<Watched<V1, V, O>, never,
    Making | Current | OnPage | Session.Samples<Id> | ServicesOf<Game<S, R>> | Deferred<R2> | Session.Way<P>>
  <S, V, O, Id extends string = string, R2 = never>(
    name: string, view: Contract<S, V, O, Id>, options: Session.Following<R2> & Looking & { readonly at: Session.InRoom }
  ): Effect.Effect<Watched<S, V, O>, never, Making | Current | OnPage | Session.Samples<Id> | Session.Transport | Deferred<R2>>
} = ((
  name: string, what: Projector<Game> | Contract<unknown, unknown, unknown>,
  options: Session.Following & Looking & { readonly at?: Session.Place; readonly props?: unknown } = {}
) => {
  const projector = "bind" in what ? what : undefined, { lead, at = Session.here() } = options
  // A room has the rules, so this machine needs them only at home.
  const game = at._tag === "Here" ? projector?.game : undefined
  return Effect.map(opening(name, game, { ...options, at }, looking(projector?.view ?? what as Contract<unknown, unknown, unknown>, lead, projector)), held => {
    const { link, mine, tick, model, "~arcadekit/Match": node } = held as Session.Match<Shape & { model: readonly View<unknown, unknown, unknown>[] }>
    const views = Effect.map(model, Option.getOrElse((): readonly View<unknown, unknown, unknown>[] => []))
    return {
      link, mine, tick, views, "~arcadekit/Match": node,
      model: Effect.map(views, ([first]) => Option.fromUndefinedOr(first)),
      view: Effect.zipWith(Me, views, ({ id }, views) => Option.fromUndefinedOr(views.find(({ player }) => player?.id === id)))
    }
  })
}) as never
