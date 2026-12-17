import { Effect, Schema } from "effect"
import { Simulation, Policy } from "arcadekit"
import { Outbox } from "arcadekit/outbox"
import { Finished, Race } from "./race.ts"

export const crossing = "harbor/first-crossing"
export const contract = {
  version: 1, result: Schema.Struct({ ticks: Schema.Int }), message: Schema.Struct({ stamp: Schema.String })
}
export const parcel = (runId: string, ticks: number) => ({
  key: runId, result: { ticks }, message: { stamp: "First crossing" }
})
export function harbor(store: Outbox.Store, clock: Effect.Effect<number> | undefined = undefined) {
  const queue = Outbox.make(store, {
    ...contract, name: "harbor", leaseMs: 1200, retryMs: 500, ...(clock && { now: clock })
  })
  // A second namespace stands in for a remote service with a unique key constraint.
  const ledger = Outbox.make(store, { ...contract, name: "stamps" })
  const record = Policy.durable(queue).on(Race, Finished, ({ props, event }) => parcel(props.runId, event.ticks))
  const game = Simulation.fromScene(Race).pipe(Simulation.withPolicy(record))
  return { game, queue, ledger }
}
