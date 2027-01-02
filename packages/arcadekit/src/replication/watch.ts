import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Args, Closed, Game, ServicesOf, Shape } from "../internal/kernel/game.js"
import { type Current, type Making, Plays } from "../internal/node/tree.js"
import { opening } from "../internal/page/opening.js"
import type { Deferred, Followable, OnPage } from "../Node.js"
import { Me } from "../Player.js"
import * as Session from "../Session.js"
import { looking } from "./look.js"
import type { Contract, DataOf, Listing } from "./model.js"
import type { Projector } from "./session.js"
import type { Known } from "./stage.js"

/**
 * A match that this machine is only shown. It has nodes of the contracts that the room lists, which `Node.follow`,
 * `Seat.follow` and `Seat.each` take as they do those of a game. All of it is confirmed, so no rollback takes it back.
 *
 * In the branch of a seat it is what the player there knows. Elsewhere it is what the first player of this machine does,
 * or a spectator.
 */
export interface Watched<Nodes extends readonly Contract[] = readonly Contract[]>
  extends Pick<Session.Match, "link" | "mine" | "tick">, Required<Followable<Nodes[number]>>
{
  /**
   * What each node of a contract holds, in the order in which they were first shown. Empty, while the room has not
   * answered or once the link is lost.
   */
  readonly all: <C extends Nodes[number]>(contract: C) => Effect.Effect<readonly DataOf<C>[]>
}

interface Looking {
  /** How many ticks ahead of the newest view this machine sends what its players do, so that it arrives in time. Eight by default. */
  readonly lead?: number
}

/**
 * Open a match of which this page is only shown some nodes, such as a game with a hidden hand. What they are is listed in
 * `Replica.define`, and the server decides what each player sees of them.
 *
 * With the listing alone the match has to be in a room, and this machine never holds its rules. With what `project` makes
 * it can also be at home, which is where it is without `at`. The machine runs the game then, so a screen for a room works
 * for practice as well, and nothing is hidden from whoever owns the machine.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Score extends Node.Contract<Score>()("Score", { points: Schema.Int }) {}
 * const Scoreboard = Replica.define({ name: "Scoreboard", version: 1, nodes: [Score] })
 *
 * class ScoreView extends Node.Service<ScoreView>()("ScoreView", {
 *   make: (score: Node.Observed<typeof Score>) => Effect.succeed({ points: score.points })
 * }) {}
 *
 * export class Stand extends Node.Service<Stand>()("Stand", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Replica.watch("Match", Scoreboard, { at: Session.room("harbor") })
 *     yield* Node.follow(Score, ScoreView, { in: match })
 *     return { link: match.link }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.3
 */
export const watch: {
  <S extends Shape, R, const Nodes extends readonly Contract[], Id extends string, P extends Session.Place = Session.Here, R2 = never>(
    name: string, view: Projector<Game<S, R>, Nodes, Id> & Closed<R>,
    ...options: Args<S, Session.Following<R2> & Looking & { readonly at?: P }>
  ): Effect.Effect<Watched<Nodes>, never,
    Making | Current | OnPage | Session.Samples<Id> | ServicesOf<Game<S, R>> | Deferred<R2> | Session.Way<P>>
  <const Nodes extends readonly Contract[], Id extends string = string, R2 = never>(
    name: string, view: Listing<Nodes, Id>, options: Session.Following<R2> & Looking & { readonly at: Session.InRoom }
  ): Effect.Effect<Watched<Nodes>, never, Making | Current | OnPage | Session.Samples<Id> | Session.Transport | Deferred<R2>>
} = ((
  name: string, what: Projector<Game> | Listing,
  options: Session.Following & Looking & { readonly at?: Session.Place; readonly props?: unknown } = {}
) => {
  const projector = "bind" in what ? what : undefined, { lead, at = Session.here() } = options
  // A room has the rules, so this machine needs them only at home.
  const game = at._tag === "Here" ? projector?.game : undefined
  return Effect.map(opening(name, game, { ...options, at }, looking(projector?.view ?? what as Listing, lead, projector)), held => {
    const { link, mine, tick, model, "~arcadekit/Match": node } = held as Session.Match<Shape & { readonly model: Known }>
    return {
      link, mine, tick, "~arcadekit/Match": node,
      all: ({ key }: Contract) => Effect.contextWith((around: Context.Context<never>) => {
        const inside = around as Context.Context<any>, player = Context.getOrUndefined(inside, Plays)?.match === node
          ? Context.getOrUndefined(inside, Me)?.id : undefined
        return Effect.map(model, Option.match({ onNone: () => [], onSome: known => known.all(player, key) }))
      })
    }
  })
}) as never
