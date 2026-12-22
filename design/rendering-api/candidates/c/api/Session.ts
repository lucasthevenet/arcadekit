/** One running simulation, addressed from outside by the same contracts scenes use inside. */
import { Schema, type Effect, type Scope, type Stream } from "effect"
import { Event, type Player } from "./unchanged.ts"
import type * as Scene from "./Scene.ts"

/** Heard by the local scene that declared the simulation, when a session closes or cannot be joined. */
export class Ended extends Event.make("Ended", { reason: Schema.String }) {}

/** A path from the root, such as `[Race, Boat.at(ana), Inventory]`. Steps may be left out while the name is unique. */
export type Path = readonly [Scene.Ref | Scene.Address, ...(Scene.Ref | Scene.Address)[]]
type Last<P extends Path> = P extends readonly [...unknown[], infer L] ? L : never
export type At<P extends Path> = Scene.Model<Scene.SpecOf<Last<P>>>

/** One player's input for one tick: the only thing that crosses the network or enters a recording. */
export interface Frame {
  /** Values of non-neutral controls by id. A button carries `held` and `pressed`. */
  readonly controls: Readonly<Record<string, number | readonly [number, number] | { readonly held: boolean; readonly pressed: boolean }>>
  /** Player messages, each addressed by a path of names and encoded keys. */
  readonly messages: readonly { readonly to: readonly (readonly [name: string, key: string])[]; readonly message: unknown }[]
}

export interface Recording<out D extends Scene.Root> {
  readonly simulation: D["name"]
  readonly start: string
  /** `ticks[t][slot]` */
  readonly ticks: readonly (readonly Frame[])[]
}

export interface Session<out D extends Scene.Root> {
  readonly scene: Scene.Ref<D>
  readonly read: <const P extends Path>(...path: P) => Effect.Effect<At<P> | undefined>
  readonly events: Stream.Stream<{ readonly tick: number; readonly path: readonly string[]; readonly event: unknown }>
  readonly step: (frames?: readonly Frame[]) => Effect.Effect<void>
  readonly checkpoint: Effect.Effect<string>
}

/** Run a simulation without a view: on a server, in a worker, in a test. */
export declare function open<D extends Scene.Root, U extends readonly Scene.Use[], H extends string, R>(
  logic: Scene.Logic<D, U, H, R> & Scene.Mountable<R>, props: Scene.Props<D>, options: { readonly players: readonly Player.Id[]; readonly seed?: number }
): Effect.Effect<Session<D>, never, R | Scope.Scope>

/** Join a room with prediction and rollback. The result drives a child declared with `session`. */
export interface Transport { readonly "~arcadekit/Transport": unique symbol }
export declare function join<D extends Scene.Root, U extends readonly Scene.Use[], H extends string, R>(
  logic: Scene.Logic<D, U, H, R> & Scene.Mountable<R>, options: { readonly room: string; readonly maxPrediction?: number }
): Effect.Effect<Session<D>, Refused, R | Transport>
export interface Refused { readonly _tag: "Refused"; readonly reason: string }

/** Run a recording again. The final checkpoint is equal if the rules are the same. */
export declare function replay<D extends Scene.Root, U extends readonly Scene.Use[], H extends string, R>(
  logic: Scene.Logic<D, U, H, R> & Scene.Mountable<R>, recording: Recording<NoInfer<D>>
): { readonly checkpoint: string }
