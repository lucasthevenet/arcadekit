/** `Level` of the design. All but `world` is built, and passed on. */
import type { Effect, Option, Schema } from "effect"
import type { Node, Policy } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Bounds2, Bounds3 } from "arcadekit/math"
import type { Game, Shape } from "../../../packages/arcadekit/dist/internal/kernel/game.js"
import type { Current, Making, Wiring } from "../../../packages/arcadekit/dist/internal/node/tree.js"
import type { Declaration } from "../../../packages/arcadekit/dist/internal/protocol.js"
import type { Definition, Objects, Plan } from "../../../packages/arcadekit/dist/level/Level.js"

export {
  add, asset, decode, define, type Definition, despawn, InvalidLevel, type Format, type Grid, type Links, linksSchema, type Objects,
  type Placement, type Plan, position, spawn, type Spawn, tileAt
} from "../../../packages/arcadekit/dist/level/Level.js"

/** The sections that `stream` keeps. */
export interface Sections<in Id extends string, out Shape> {
  /** Those whose map has arrived. */
  readonly all: Effect.Effect<readonly Shape[]>
  readonly of: (id: Id) => Effect.Effect<Option.Option<Shape>>
}
interface Own<Id extends string, Map> {
  readonly id: Id
  readonly map: Map
}
/** As in `Player.each`: a class that needs more than its own props is not taken without `props`. */
type OnlyOwn<Props, Id extends string, Map> = Own<Id, Map> extends Props ? unknown
  : { readonly "~arcadekit/Missing": "This class needs `props`" }
type Unlisted = { readonly "~arcadekit/Missing": "List `Wanted` in emits and `Arrived` in accepts" }

/** A world in sections. The authority has the maps, and a game is told one when a player comes near. */
export interface World<Name extends string, T extends Objects, L extends string, Id extends string, B> {
  /** The props that every section node has. */
  readonly props: { readonly id: Schema.Codec<Id, string>; readonly map: Definition<T, L>["schema"] }
  /** What a game asks for. It lists this in `emits`. */
  readonly Wanted: Declaration<`${Name}.Wanted`, { readonly ids: Schema.$Array<Schema.Codec<Id, string>> }>
  /** What it is told. It lists this in `accepts`. */
  readonly Arrived: Declaration<`${Name}.Arrived`, World<Name, T, L, Id, B>["props"]> & { readonly source: "authority" }
  /**
   * Keep a node for each section that is near, from the tick its map arrives in. `around` runs on every tick, as a handler.
   * `props` runs once for each section, and its answer is saved with the node.
   */
  readonly stream: {
    <Self, Offered, S extends Offered, Props extends Own<Id, Plan<T, L>>, R, R1, R2 = never>(
      name: string, type: Node.Class<Self, Offered, Props, R, string, S>,
      options: {
        readonly around: Effect.Effect<readonly B[], never, R1>
        readonly props: (id: Id) => Omit<NoInfer<Props>, "id" | "map"> | Effect.Effect<Omit<NoInfer<Props>, "id" | "map">, never, R2>
      }
    ): Effect.Effect<Sections<Id, S>, never, Streaming<Name, Self, R, R1 | R2>>
    <Self, Offered, S extends Offered, Props, R, R1>(
      name: string, type: Node.Class<Self, Offered, Props, R, string, S> & OnlyOwn<Props, Id, Plan<T, L>>,
      options: { readonly around: Effect.Effect<readonly B[], never, R1> }
    ): Effect.Effect<Sections<Id, S>, never, Streaming<Name, Self, R, R1>>
  }
  /** What the authority runs. It loads what a game asks for. A load that fails is logged, and the game asks again. */
  readonly load: <S extends Shape>(
    game: Game<S, unknown> & (`${Name}.Wanted` extends S["sent"]["_tag"] ? `${Name}.Arrived` extends S["heard"]["_tag"] ? unknown : Unlisted : Unlisted)
  ) => Policy.Authority<never, Asset.Store>
}
type Streaming<Name extends string, Self, R, R1> =
  | Current | Making | Wiring | Node.Open<Self, R> | Node.Deferred<R1> 
  | Node.Deferred<Node.Accepts<`${Name}.Arrived`> | Node.Announces<`${Name}.Wanted`>>

/** `name` tells the messages of two worlds of one game apart. */
export declare function world<
  const Name extends string, T extends Objects, L extends string, Id extends string, B extends Bounds2.Bounds2 | Bounds3.Bounds3
>(
  name: Name, map: Definition<T, L>,
  sections: Readonly<Record<Id, { readonly bounds: B; readonly map: Asset.Ref<Plan<T, L>> }>>
): World<Name, T, L, Id, B>
