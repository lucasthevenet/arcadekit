import type * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import type * as Effect from "effect/Effect"
import type * as Stream from "effect/Stream"
import type { Ticket } from "./Message.js"
import type * as Player from "./Player.js"
import type { Closed, InputFull, Lagged, PolicyBusy, TickFailed } from "./internal/errors.js"
import type * as Scene from "./Scene.js"
import type { Source } from "./internal/trace.js"

export interface Definition<S extends Scene.Any, I extends S> {
  readonly name: string
  readonly version?: number
  readonly initial: I
}

export class Inactive extends Data.TaggedError("Inactive")<{ readonly scene: string }> {}
export class TransitionFailed<P> extends Data.TaggedError("TransitionFailed")<{
  readonly key: number
  readonly cause: Cause.Cause<P>
}> {}

export type Instance<S extends Scene.Any> = S extends Scene.Any ? {
  readonly id: number
  readonly parentId?: number
  readonly hosted?: true
  /** Stable name in the parent's children declaration, independent of the instance ID. */
  readonly childName?: string
  readonly childKey?: string
  readonly pending?: number
  readonly scene: S
  readonly name: S["spec"]["name"]
  readonly status: Scene.Status
  readonly state: Scene.State<S["spec"]>
} : never

export interface Snapshot<S extends Scene.Any, P = never> {
  readonly tick: number
  readonly current: Instance<S>
  /** Parents before children, with siblings in declaration order. */
  readonly scenes: readonly Instance<S>[]
  readonly pending: number | undefined
  readonly lastTransition: { readonly _tag: "Applied"; readonly key: number } | TransitionFailed<P> | undefined
}

export type Inputs<S extends Scene.Any> = {
  readonly [T in S as T["spec"]["name"]]?: Partial<Scene.Controls<T["spec"]>>
}

export type MatchFrame<S extends Scene.Any, P> = {
  readonly state: Snapshot<S, P>
  readonly frames: readonly (S extends Scene.Any ? {
    readonly id: number
    readonly name: S["spec"]["name"]
    readonly frame: Scene.Frame<S["spec"]>
  } : never)[]
}

export type MatchEvent<S extends Scene.Any> = S extends Scene.Any ? {
  readonly name: S["spec"]["name"]
  readonly id: number
  readonly tick: number
  readonly index: number
  readonly event: Scene.Fact<S["spec"]>
} : never

export interface Match<S extends Scene.Any, E = never, P = never> extends Source {
  readonly player: <T extends S>(scene: T, options?: { readonly instance: number; readonly slot?: number }) => Player.Player<T["spec"], Inactive>
  readonly send: <T extends S, A extends Scene.Intent<T["spec"]>>(
    scene: T, message: A, options?: { readonly instance: number }
  ) => Effect.Effect<Ticket<Scene.Receipt<Extract<Scene.Messages<T["spec"]>, { readonly tag: A["_tag"] }>>>, Closed | Inactive | InputFull>
  readonly step: (inputs?: Inputs<S>) => Effect.Effect<MatchFrame<S, P>, Closed | PolicyBusy | TickFailed>
  readonly read: <A>(select: (state: Snapshot<S, P>) => A) => Effect.Effect<A, Closed>
  readonly changes: <A>(select: (state: Snapshot<S, P>) => A) => Stream.Stream<A, Closed>
  readonly events: Stream.Stream<MatchEvent<S>, Closed | Lagged>
  /** Last committed tree. Pending loads, input queues and live resources stay with this match. */
  readonly checkpoint: Effect.Effect<string>
  readonly awaitExit: Effect.Effect<void, E | TickFailed>
  readonly stop: Effect.Effect<void>
}
