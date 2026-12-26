/**
 * Parcel Pier: one crossing of the harbor, and one parcel that must arrive exactly once.
 *
 * The crossing is a simulation of its own, and the policy that records it runs on the authority of the
 * session a page opens, on confirmed ticks only, so a predicted finish never writes a parcel.
 */
import { Effect, Schema } from "effect"
import { Message, Node, Policy } from "arcadekit"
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

export class Crossing extends Node.Service<Crossing>()("Crossing", {
  make: Effect.fnUntraced(function*() {
    /** How far the boat is. It covers one unit each tick, so this is also how long it took. */
    const distance = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const ticks = (yield* distance.get) + 1
      if (ticks > length) return
      yield* distance.set(ticks)
      if (ticks === length) yield* Node.announce(new Finished({ ticks }))
    }))
    return { distance: distance.get }
  })
}) {}

export const CrossingGame = Node.simulation(Crossing, { emits: [Finished] })

export function harbor(store: Outbox.Store, clock: Effect.Effect<number> | undefined = undefined) {
  const queue = Outbox.make(store, {
    ...contract, name: "harbor", leaseMs: 1200, retryMs: 500, ...(clock && { now: clock })
  })
  // A second namespace stands in for a remote service with a unique key constraint.
  const ledger = Outbox.make(store, { ...contract, name: "stamps" })
  // The queue refuses a second parcel for the same crossing, so a replay of the run writes nothing new.
  const record = Policy.onConfirmed(CrossingGame, Finished, ({ message }) =>
    Effect.as(Effect.ignore(queue.commit(parcel(crossing, message.ticks))), []))
  return { queue, ledger, record }
}
