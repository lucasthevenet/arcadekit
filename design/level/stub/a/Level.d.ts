/** `Level` of shape A: the library owns the way of a map into the game, and a section is handed its map. */
import type { Effect, Option, Schema, Scope } from "effect"
import type { Message, Node, Node2D, Policy } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import type { Bounds2 } from "arcadekit/math"
import type { Current, Making, Wiring } from "../../../../packages/arcadekit/dist/internal/node/tree.js"
import type { Definition, Objects, Plan, Spawn } from "../../../../packages/arcadekit/dist/level/Level.js"

export * from "../../../../packages/arcadekit/dist/level/Level.js"

type Handlers<T extends Objects, R> = {
  readonly [K in keyof T & string]: ((item: Extract<Spawn<T>, { readonly _tag: K }>, at: Node2D.At) => Effect.Effect<unknown, never, R>) | "marker"
}
/** Add a node for each object of a map. Every object type needs a handler, or the word that it is only a marker. */
export declare function add<T extends Objects, R>(map: Plan<T>, handlers: Handlers<T, R>): Effect.Effect<void, never, R>

export declare class Wanted extends Message.make("Level.Wanted", {} as { id: Schema.String }) {}
export interface World<T extends Objects> {
  /** The props of a section node. */
  readonly section: Schema.Codec<{ readonly id: string; readonly map: Plan<T> }, unknown>
  readonly Wanted: typeof Wanted
  readonly Arrived: Message.FromAuthority
  /** Keep a node for each section that is near, from the tick its map arrives in. */
  readonly stream: <Self, Offered, Shape extends Offered, R, R1>(
    name: string, type: Node.Class<Self, Offered, { readonly id: string; readonly map: Plan<T> }, R, string, Shape>,
    options: { readonly around: Effect.Effect<readonly Bounds2.Bounds2[], never, R1> }
  ) => Effect.Effect<
    { readonly all: Effect.Effect<readonly Shape[]>; readonly of: (id: string) => Effect.Effect<Option.Option<Shape>> },
    never, Current | Making | Wiring | Node.Open<Self, R> | Node.Deferred<R1>
  >
  /** What the authority runs: load what is wanted, and tell the game. */
  readonly load: Policy.Authority<Asset.LoadError, Asset.Store | Scope.Scope>
}
export declare function world<T extends Objects>(
  map: Definition<T>, sections: Readonly<Record<string, { readonly bounds: Bounds2.Bounds2; readonly map: Asset.Ref<Plan<T>> }>>
): World<T>
