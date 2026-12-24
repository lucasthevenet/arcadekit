/**
 * Parcel Pier: one crossing of the harbor, and one parcel that must arrive exactly once.
 *
 * The crossing is a simulation of its own, and the policy that records it runs on the authority of the
 * session a tree opens, on confirmed ticks only, so a predicted finish never writes a parcel.
 */
import { Effect, Schema } from "effect"
import { Message, Policy, Scene } from "arcadekit"
import { Outbox } from "arcadekit/outbox"

export const crossing = "harbor/first-crossing"
export const contract = {
  version: 1, result: Schema.Struct({ ticks: Schema.Int }), message: Schema.Struct({ stamp: Schema.String })
}
export const parcel = (runId: string, ticks: number) => ({
  key: runId, result: { ticks }, message: { stamp: "First crossing" }
})

/** The length of the harbor, in ticks of the boat. */
export const length = 100

export class Finished extends Message.make("Finished", { ticks: Schema.Int }) {}

export const Crossing = Scene.simulation({
  name: "Crossing",
  model: Schema.Struct({ distance: Schema.Int, finished: Schema.Boolean }),
  emits: [Finished],
  shares: ({ model }) => model
})
export const CrossingLogic = Crossing.logic({
  init: () => ({ distance: 0, finished: false }),
  step: $ => {
    if ($.model.finished) return $.model
    const distance = $.model.distance + 1
    return distance < length
      ? $.evolve({ distance })
      : $.evolve({ distance, finished: true }).emit(new Finished({ ticks: $.tick }))
  }
})

export function harbor(store: Outbox.Store, clock: Effect.Effect<number> | undefined = undefined) {
  const queue = Outbox.make(store, {
    ...contract, name: "harbor", leaseMs: 1200, retryMs: 500, ...(clock && { now: clock })
  })
  // A second namespace stands in for a remote service with a unique key constraint.
  const ledger = Outbox.make(store, { ...contract, name: "stamps" })
  // The queue refuses a second parcel for the same crossing, so a replay of the run writes nothing new.
  const record = Policy.onConfirmed(Crossing, Finished).make(({ message }) =>
    Effect.as(Effect.ignore(queue.commit(parcel(crossing, message.ticks))), []))
  return { queue, ledger, record }
}
