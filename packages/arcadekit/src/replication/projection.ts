/**
 * How what a contract exposes is made of a game, for one viewer and one commit. It knows neither packets nor pages, and it
 * is the only thing here that reads the game.
 */
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import type { State } from "../internal/kernel/records.js"
import { type Info, Me } from "../Player.js"
import { codecs } from "./codecs.js"
import type { Any, EntityOf, OwnerOf, SharedOf } from "./contract.js"
import { type Interest, type Test, Viewer } from "./Interest.js"

/** Asks who is shown the match in a place that is the same for everybody. */
type Public<R> = Me extends R ? OnlyOwner : Viewer extends R ? OnlyInterest : unknown
/** Interest is asked for a spectator too, who is no player. */
type Anybody<R> = Me extends R ? OnlyOwner : unknown
interface OnlyOwner { readonly "~arcadekit/Missing": "Only `owner` and `Interest.player` are about one player" }
interface OnlyInterest { readonly "~arcadekit/Missing": "Only `interest` knows who is shown the match" }
type Answer<A, R> = A | Effect.Effect<A, never, R>

/** Things that come and go for a player, such as what is near. */
export interface Entities<Root, V, X, R> {
  /** Everything there is, whoever may see it. Two may have one id when interest never lets both through. */
  readonly from: (root: Root) => Answer<Iterable<X>, R> & Public<NoInfer<R>>
  /** A name that stays, and that tells nothing. */
  readonly id: (item: X) => string
  /** What is told of one that is let through. It is the same for everybody who gets it. */
  readonly value: (item: X) => V
}

export type Implementation<C extends Any, Root, X, RS, RO, RE, RI> = {
  /** It is made once in a tick, and everybody gets the same. */
  readonly shared: (root: Root) => Answer<SharedOf<C>, RS> & Public<NoInfer<RS>>
  /** `Player.Me` is the player it is for. */
  readonly owner?: (root: Root) => Answer<OwnerOf<C>, RO>
  readonly entities?: Entities<Root, EntityOf<C>, X, RE>
  /**
   * Who gets which of them. It runs once in a tick for each player, and for a spectator. Name the root also when you do not
   * use it, as in `_ => Interest.everybody(...)`. TypeScript looks at a function without a parameter before it knows the items.
   */
  readonly interest?: (root: Root) => Interest<NoInfer<X>, RI> & Anybody<NoInfer<RI>>
} & Parts<C>
/** The parts that the contract has, and no others. They stand apart, because nothing is inferred through a choice. */
type Parts<C extends Any> =
  & ([OwnerOf<C>] extends [never] ? { readonly owner?: never } : { readonly owner: unknown })
  & ([EntityOf<C>] extends [never] ? { readonly entities?: never; readonly interest?: never }
    : { readonly entities: unknown; readonly interest: unknown })

/** What one viewer is to know of one commit, as JSON. */
export interface Exposed {
  readonly shared: Schema.Json
  readonly owner: Schema.Json | undefined
  /** Give `take` each thing that they get, where `known` says what they have had until now. */
  readonly rows: (known: (id: string) => boolean, take: (id: string, value: Schema.Json) => void) => void
}

/** What is the same for everybody at one commit. What is told of a row is made when the first viewer gets it, and never twice. */
interface Common {
  readonly shared: Schema.Json
  readonly items: readonly unknown[]
  readonly told: (Schema.Json | undefined)[]
}

/** The same as an `Implementation`, once the types have done their work. */
interface Made {
  readonly shared: (root: unknown) => unknown
  readonly owner?: (root: unknown) => unknown
  readonly entities?: Entities<unknown, unknown, unknown, never>
  readonly interest?: (root: unknown) => Interest<unknown>
}

export function exposing(view: Any, { shared, owner, entities, interest }: Made) {
  const codec = codecs(view)
  if (!!codec.owner !== !!owner || !!view.entity !== !!entities || !!entities !== !!interest) {
    throw new TypeError(`The implementation of ${view.key} has other parts than the view`)
  }
  const ask = (state: State, what: (root: unknown) => unknown) => state.game.read(what as never) as unknown
  /** Rooms that share a projection take turns, so this is kept for each commit and not only for the newest. */
  const commits = new WeakMap<State, Common>()
  const commonOf = (state: State): Common => {
    const found = commits.get(state)
    if (found) return found
    const all = entities ? ask(state, entities.from) as Iterable<unknown> : [], items = Array.isArray(all) ? all : Array.from(all)
    const made = { shared: codec.shared.encode(ask(state, shared)), items, told: new Array<undefined>(items.length) }
    commits.set(state, made)
    return made
  }
  return (state: State, player: Info | null): Exposed => {
    const { shared, items, told } = commonOf(state)
    return {
      shared,
      owner: player && owner ? codec.owner!.encode(ask(state, root => {
        const made = owner(root)
        return Effect.isEffect(made) ? Effect.provideService(made as Effect.Effect<unknown, never, Me>, Me, player) : made
      })) : undefined,
      rows(known, take) {
        if (!entities) return
        const { id: idOf, value } = entities
        const gets = ask(state, root => Effect.provideService(interest!(root), Viewer, { player })) as Test<unknown>
        for (let i = 0; i < items.length; i++) {
          const item = items[i], id = idOf(item)
          if (gets(item, known(id)) === true) take(id, told[i] ??= codec.entity.encode(value(item)))
        }
      }
    }
  }
}
