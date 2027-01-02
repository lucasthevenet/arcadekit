/** A match that a node of a page opens through a view of it. */
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type { Args, Closed, Game, ServicesOf, Shape as GameShape } from "../internal/kernel/game.js"
import { adopt, type Current, type Kind, type Making } from "../internal/node/tree.js"
import { opening } from "../internal/page/opening.js"
import type { Class, Deferred, Described, Drawn, Either, Implementation, Implements, InMatch, Keeps, OnPage, Open, Owned } from "../Node.js"
import { Me } from "../Player.js"
import * as Session from "../Session.js"
import type { Any, ListensOf, View } from "./contract.js"
import { looking } from "./look.js"
import type { Presentation } from "./presentation.js"
import { type AnyNode, type Scene, sceneOf } from "./scene.js"
import type { Projection } from "./serving.js"
import { Drawing } from "./visible.js"

/** The views of this machine at one moment: all confirmed, or all as they are shown. */
export interface Views<out C extends Any> {
  /** That of the player of this branch. Nothing, while the room has not answered or once the link is lost. */
  readonly own: Effect.Effect<Option.Option<View<C>>, never, Me>
  /** One for each player of this machine, or that of a spectator. For a node that draws the whole screen. */
  readonly all: Effect.Effect<readonly View<C>[]>
  /** The first of `all`. */
  readonly first: Effect.Effect<Option.Option<View<C>>>
}

/** A match that a page sees only through a view of it. */
export interface Match<out C extends Any> extends Pick<Session.Match, "link" | "mine" | "tick" | "~arcadekit/Match"> {
  /** What the server has said. Nothing takes it back, so what a page plays, counts and saves follows from this. */
  readonly confirmed: Views<C>
  /** What the players see now, which is what to draw. What follows from it is a guess, as with `Session.Match.predicted`. */
  readonly shown: Views<C>
}
/** A match whose nodes this page is told of. */
export interface Told<out Shape> extends Pick<Session.Match, "link" | "mine" | "tick" | "~arcadekit/Match"> {
  /** What its first node offers on this page. */
  readonly root: Shape
  readonly "~arcadekit/Nodes": true
}
type Drawable = Drawn<any, any, string, AnyNode, any> | Class<any, any, any, any, string, any> | AnyNode
type Hears<N> = N extends Drawn<any, any, string, infer C, any> ? Hears<C> : N extends Class<any, any, any, any, string, infer Made extends Keeps<AnyNode>> ? Hears<ReturnType<Made["~arcadekit/Node/Keeps"]>> : N extends Described<any, any, any, any, infer Id> ? Id : never
type Draws<N> = N extends Class<infer Self, any, any, infer R, string, any> ? Open<Self, R> : N extends Drawn<infer Self, any, any, any, infer R> ? Open<Self, R> : never
/** What the nodes of a match ask of a page. What only the rules need is not there. */
type OnPages<Self, R, N> = Exclude<Open<Self, R | Draws<N>>, Implements<any> | Either<InMatch | Owned | Me>>

export interface Telling<N extends readonly Drawable[]> {
  /**
   * How this page makes the nodes that it is told of: a class of `Node.implement` that draws them, or the contract itself
   * for those that it only reads. It passes over all others.
   */
  readonly nodes: N
  /** How many ticks ahead of the newest view this machine sends what its players do, so that it arrives in time. Eight by default. */
  readonly lead?: number
}

interface Looking<C extends Any> {
  /** How many ticks ahead of the newest view this machine sends what its players do, so that it arrives in time. Eight by default. */
  readonly lead?: number
  /** What is shown in another way than it is confirmed, in this order. `confirmed` does not change, and the room hears nothing of it. */
  readonly present?: readonly Presentation<C>[]
}

/**
 * Open a match that this page sees only through a view of it, such as a game with a hidden hand. It is `Session.add` for a
 * page that may not know everything. `shown` is what to draw, and `confirmed` is for what cannot be taken back, such as a
 * sound, a score or a save. Each has the view of the player of this branch, and those of everybody at this machine.
 *
 * With the contract alone the match has to be in a room, and this machine never holds its rules. With what
 * `Replica.implement` makes, it can also be at home, which is where it is without `at`. The machine runs the game then, so a
 * screen for a room works for practice as well, and nothing is hidden from whoever owns the machine.
 *
 * @example
 * ```ts
 * import { Effect, Schema } from "effect"
 * import { Node, Session } from "arcadekit"
 * import { Replica } from "arcadekit/replication"
 *
 * class Standings extends Replica.Contract("Standings", { version: 1, shared: Schema.Int }) {}
 *
 * export class Stand extends Node.Service<Stand>()("Stand", {
 *   make: Effect.gen(function*() {
 *     const match = yield* Replica.add("Match", Standings, { at: Session.room("harbor") })
 *     return { standings: match.shown.first }
 *   })
 * }) {}
 * ```
 *
 * @category Pages
 * @since 1.0.0-alpha.4
 */
export const add: {
  <C extends Any, S extends GameShape, R, RV, P extends Session.Place = Session.Here, R2 = never>(
    name: string, view: Projection<C, Game<S, R>, RV> & Closed<R>,
    ...options: Args<S, Session.Following<R2> & Looking<NoInfer<C>> & { readonly at?: P }>
  ): Effect.Effect<Match<C>, never,
    Making | Current | OnPage | Session.Samples<ListensOf<C>> | ServicesOf<Game<S, R>> | RV | Deferred<R2> | Session.Way<P>>
  <Self, Offered, Shape extends Offered, R, const N extends readonly Drawable[], S extends GameShape, RG, P extends Session.Place = Session.Here, R2 = never>(
    name: string, root: Class<Self, Offered, {}, R, string, Shape>,
    options: Session.Following<R2> & Telling<N> & { readonly at?: P; readonly game: Projection<Scene, Game<S, RG>> & Closed<RG> }
  ): Effect.Effect<Told<Shape>, never, Making | Current | OnPage | Session.Samples<Hears<N[number]>> | ServicesOf<Game<S, RG>>
    | OnPages<Self, R, N[number]> | Session.Way<P> | Deferred<R2>>
  <Self, Offered, Shape extends Offered, R, const N extends readonly Drawable[], R2 = never>(
    name: string, root: Class<Self, Offered, {}, R, string, Shape>,
    options: Session.Following<R2> & Telling<N> & { readonly at: Session.InRoom }
  ): Effect.Effect<Told<Shape>, never, Making | Current | OnPage | Session.Samples<Hears<N[number]>> | Session.Transport
    | OnPages<Self, R, N[number]> | Deferred<R2>>
  <C extends Any, R2 = never>(
    name: string, view: C, options: Session.Following<R2> & Looking<NoInfer<C>> & { readonly at: Session.InRoom }
  ): Effect.Effect<Match<C>, never, Making | Current | OnPage | Session.Samples<ListensOf<C>> | Session.Transport | Deferred<R2>>
} = ((
  name: string, what: Projection<Any, Game> | Any | Implementation,
  options: Session.Following & Looking<any> & { readonly at?: Session.Place; readonly props?: unknown } = {}
) => {
  if ("make" in what) return telling(name, what, options as never)
  const projection = "open" in what ? what : undefined, { at = Session.here() } = options
  // A room has the rules, so this machine needs them only at home.
  const game = at._tag === "Here" ? projection?.game : undefined
  return Effect.map(opening(name, game, { ...options, at }, looking(projection?.view ?? what as Any, options, projection)), held => {
    const { link, mine, tick, model, "~arcadekit/Match": node, "~arcadekit/Shown": shown } = held as Session.Match
    return { link, mine, tick, "~arcadekit/Match": node, confirmed: viewsOf(model as never), shown: viewsOf(shown as never) }
  })
}) as never

/** What a page makes of a node that it is told of, which offers that as well. */
function drawing(one: Drawable): Kind {
  if (!("make" in one)) return { key: one.key, make: Effect.succeed }
  const { key, make } = one as unknown as Kind
  return { key, make: told => Effect.map(make(told), made => ({ ...told, ...made as object })) }
}

function telling(
  name: string, root: Implementation,
  { game, nodes, ...options }: Session.Following & Telling<readonly Drawable[]> & { readonly at?: Session.Place; readonly game?: Projection<Any, Game> }
) {
  const { at = Session.here() } = options, home = at._tag === "Here" ? game?.game : undefined
  const scene = sceneOf(root.key, nodes.map(one => "contract" in one ? (one as Drawn<any, any, string, AnyNode, any>).contract : one as AnyNode))
  const opened = opening(name, home, { ...options, at }, looking(scene, options, game))
  return Effect.flatMap(opened, held => {
    const { link, mine, tick, "~arcadekit/Match": match } = held as Session.Match
    const told = { match: match as never, kinds: new Map(nodes.map(one => [one.key, drawing(one)])) }
    return Effect.map(Effect.provideService(adopt(root as unknown as Kind, `${name} nodes`, {}), Drawing, told),
      root => ({ link, mine, tick, "~arcadekit/Match": match, "~arcadekit/Nodes": true, root }))
  })
}

function viewsOf(model: Effect.Effect<Option.Option<readonly View<Any>[]>>): Views<Any> {
  const all = Effect.map(model, Option.getOrElse((): readonly View<Any>[] => []))
  return {
    all, first: Effect.map(all, ([first]) => Option.fromUndefinedOr(first)),
    own: Effect.zipWith(Me, all, ({ id }, views) => Option.fromUndefinedOr(views.find(({ player }) => player?.id === id)))
  }
}
