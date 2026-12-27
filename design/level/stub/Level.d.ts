/** `Level` of the recommended shape. What is re-exported does not change. */
import type { Effect, Option, Schema } from "effect"
import type { Node, Node2D, Node3D } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Bounds2, Bounds3, Vec2 } from "arcadekit/math"
import type { Current, Making, Wiring } from "../../../packages/arcadekit/dist/internal/node/tree.js"
import type { Format, Grid, InvalidLevel, Objects, Placement } from "../../../packages/arcadekit/dist/level/Level.js"

export { InvalidLevel, type Format, type Grid, type Objects, type Placement } from "../../../packages/arcadekit/dist/level/Level.js"

type Side = "Type" | "Encoded"

/** What one editor file holds: the objects by type, in the order of their ids, and the tiles by layer. */
export interface Map<O extends Objects, L extends string, S extends Side = "Type"> {
  readonly objects: { readonly [K in keyof O & string]: readonly (Placement & { readonly props: O[K][S] })[] }
  readonly tiles: { readonly [K in L]: readonly Grid[] }
}
export interface Definition<O extends Objects, L extends string> {
  readonly schema: Schema.Codec<Map<O, L>, Map<O, L, "Encoded">>
}

export declare function define<const O extends Objects = {}, const L extends string = never>(
  parts: { readonly objects?: O; readonly tiles?: readonly L[] }
): Definition<O, L>
export declare function decode<O extends Objects, L extends string>(
  definition: Definition<O, L>, format: Format, data: unknown
): Effect.Effect<Map<O, L>, InvalidLevel>
export declare function asset<O extends Objects, L extends string>(
  definition: Definition<O, L>, format: Format, url: string, options?: Asset.Options
): Asset.Ref<Map<O, L>>

/** Where an object is, with its rotation, for `Node2D.place` and `Node3D.place`. */
export declare const at2D: (item: Placement) => Node2D.At
export declare const at3D: (item: Placement) => Node3D.At

/** The tile at a point of the map, without its flip flags. Zero where there is none. */
export declare const tileAt: (layer: readonly Grid[], point: Vec2.Vec2) => number

/** The sections that `stream` keeps. */
export interface Sections<in Id extends string, out Shape> {
  /** Those that are there, by id. */
  readonly all: Effect.Effect<readonly Shape[]>
  readonly of: (id: Id) => Effect.Effect<Option.Option<Shape>>
}
type Bounds = Bounds2.Bounds2 | Bounds3.Bounds3
interface Around<S, R> {
  readonly sections: S
  /** Asked on every tick, as a handler. A section is there while its bounds touch one of these. */
  readonly around: Effect.Effect<readonly (S[keyof S] extends Bounds3.Bounds3 ? Bounds3.Bounds3 : Bounds2.Bounds2)[], never, R>
}
/** As in `Player.each`: a class that needs more than its id is not taken without `props`. */
type OnlyId<Props extends { readonly id: string }> = { readonly id: Props["id"] } extends Props ? unknown
  : { readonly "~arcadekit/Missing": "This class needs `props`" }
type Streaming<Self, R, R1, R2> = Current | Making | Wiring | Node.Open<Self, R> | Node.Deferred<R1> | Node.Deferred<R2>

/** Keep one node for each section that is near. `props` runs once for each, and its answer is saved with the node. */
export declare function stream<
  Self, Offered, Shape extends Offered, Props extends { readonly id: string }, R,
  S extends Readonly<Record<Props["id"], Bounds>>, R1, R2 = never
>(
  name: string, type: Node.Class<Self, Offered, Props, R, string, Shape>,
  options: Around<S, R1> & {
    readonly props: (id: Props["id"]) => Omit<NoInfer<Props>, "id"> | Effect.Effect<Omit<NoInfer<Props>, "id">, never, R2>
  }
): Effect.Effect<Sections<Props["id"], Shape>, never, Streaming<Self, R, R1, R2>>
export declare function stream<
  Self, Offered, Shape extends Offered, Props extends { readonly id: string }, R, S extends Readonly<Record<Props["id"], Bounds>>, R1
>(
  name: string, type: Node.Class<Self, Offered, Props, R, string, Shape> & OnlyId<Props>, options: Around<S, R1>
): Effect.Effect<Sections<Props["id"], Shape>, never, Streaming<Self, R, R1, never>>
