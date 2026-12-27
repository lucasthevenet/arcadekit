/** `Level` of the design. What is re-exported does not change. */
import type { Effect, Option, Schema } from "effect"
import type { Node, Node2D, Policy } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Entity } from "arcadekit/ecs"
import type { Bounds2, Bounds3, Vec2 } from "arcadekit/math"
import type { Game, Shape } from "../../../packages/arcadekit/dist/internal/kernel/game.js"
import type { Current, Making, Wiring } from "../../../packages/arcadekit/dist/internal/node/tree.js"
import type { Declaration } from "../../../packages/arcadekit/dist/internal/protocol.js"
import type { Format, Grid, InvalidLevel, Links, Objects, Spawn } from "../../../packages/arcadekit/dist/level/Level.js"

export {
  despawn, InvalidLevel, type Format, type Grid, type Links, linksSchema, type Objects, type Placement, position, type Spawn
} from "../../../packages/arcadekit/dist/level/Level.js"

/** What one editor file holds. `L` are the names of its tile layers. */
export interface Plan<T extends Objects, L extends string = string, Side extends "Type" | "Encoded" = "Type"> {
  readonly format: Format
  readonly spawns: readonly { readonly [K in keyof T & string]: Omit<Spawn<T>, "_tag" | "props"> & { readonly _tag: K; readonly props: T[K][Side] } }[keyof T & string][]
  readonly grids: readonly (Grid & { readonly layer: L })[]
}
export interface Definition<T extends Objects, L extends string = string> {
  readonly schema: Schema.Codec<Plan<T, L>, Plan<T, L, "Encoded">>
}
/** The object types of a map and its tile layers. What a file has besides them is an error of the import. */
export declare function define<const T extends Objects, const L extends string = never>(
  objects: T, options?: { readonly tiles?: readonly L[] }
): Definition<T, L>
export declare function decode<T extends Objects, L extends string>(
  definition: Definition<T, L>, format: Format, data: unknown
): Effect.Effect<Plan<T, L>, InvalidLevel>
export declare function asset<T extends Objects, L extends string>(
  definition: Definition<T, L>, format: Format, url: string, options?: Asset.Options
): Asset.Ref<Plan<T, L>>
/** The tile at a point of the map, without its flip flags. Zero where there is none. */
export declare function tileAt<L extends string>(
  map: { readonly grids: readonly (Grid & { readonly layer: L })[] }, layer: NoInfer<L>, point: Vec2.Vec2
): number

type Item<T extends Objects, K extends keyof T & string> = Extract<Plan<T>["spawns"][number], { readonly _tag: K }>
/** Fill an ECS world, as today. */
export declare function spawn<T extends Objects>(
  map: Plan<T>, handlers: { readonly [K in keyof T & string]: (item: Item<T, K>) => Entity.Entity | undefined }
): Links

type Handler<Item, R> = ((item: Item, at: Node2D.At) => Effect.Effect<unknown, never, R>) | "marker"
type Handlers<T extends Objects> = { readonly [K in keyof T & string]: Handler<Item<T, K>, any> }
type NeedsOf<H> = { [K in keyof H]: H[K] extends (...args: never) => Effect.Effect<unknown, never, infer R> ? R : never }[keyof H]
/** Add a node for each object of a map. Every object type needs a handler, or the word that it is only a marker. */
export declare function add<T extends Objects, H extends Handlers<T>>(
  map: Plan<T>, handlers: H & { readonly [K in Exclude<keyof H, keyof T>]: never }
): Effect.Effect<void, never, NeedsOf<H>>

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
