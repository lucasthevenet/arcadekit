import * as Effect from "effect/Effect"
import type * as Ref from "effect/Ref"
import type * as Schema from "effect/Schema"
import { Activation } from "./activation.ts"

/**
 * Declare a `Ref` that belongs to the simulation. Checkpoints, rollback and failed requests restore it.
 *
 * Cluster has no counterpart. An entity keeps an ordinary `Ref` and forgets it on restart.
 */
export const make = <A, I>(name: string, options: {
  readonly schema: Schema.ConstraintCodec<A, I>
  readonly initial: NoInfer<A>
}): Effect.Effect<Ref.Ref<A>, never, Activation> =>
  Effect.map(Activation, scene => scene.state(name, options.schema, options.initial) as unknown as Ref.Ref<A>)
