import * as Context from "effect/Context"
import type * as Effect from "effect/Effect"
import type * as Ref from "effect/Ref"
import type * as Schema from "effect/Schema"
import type { Input, Player, Roster } from "arcadekit"

/** Where a scene lives. The type picks the rules and the id picks the instance. */
export interface Address {
  readonly type: string
  readonly id: string
}

/**
 * The running instance, provided to handlers while they are built and called.
 * `toLayer` removes it from the requirements, like `Entity.CurrentAddress`.
 */
export class Activation extends Context.Service<Activation, {
  readonly address: Address
  readonly roster: () => Roster.Roster
  readonly controls: (id: Player.Id) => Partial<Input.State<Input.Layout>> | undefined
  readonly state: (name: string, schema: Schema.ConstraintCodec<unknown, unknown>, initial: unknown) => Ref.Ref<unknown>
  readonly onTick: (run: Effect.Effect<void>) => void
  readonly onRoster: (run: Effect.Effect<void>) => void
  /** Publish once the current tick is confirmed. */
  readonly publish: (send: () => void) => void
  readonly keepAlive: (enabled: boolean) => void
}>()("arcadekit/cluster/Activation") {}
