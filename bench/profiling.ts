/**
 * What watching a kernel session costs: the same ticks with and without a profiler attached.
 *
 * The kernel asks one question per tick while nobody watches (`Running.watch`), so the plain path must stay level
 * with the profiled one to within the noise of the machine. Both paths must also reach the same checkpoint, because
 * a profiler that changes a commit is worse than a slow one.
 *
 * Run with `node bench/profiling.ts`.
 */
import assert from "node:assert/strict"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Profiler } from "arcadekit/inspector"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Couriers, CouriersLogic, Dispatch } from "../examples/couriers/couriers.ts"
import { Drop, pegDrop, settings } from "../examples/profiling/profiling.ts"

const run = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect as Effect.Effect<A, never>)

interface Case {
  readonly name: string
  readonly open: () => Session.Running
  readonly contract: { readonly name: string }
  readonly message: { readonly _tag: string }
  readonly every: number
  readonly ticks: number
}

function compare({ contract, every, message, name, open, ticks }: Case) {
  const once = (watched: boolean) =>
    Effect.scoped(Effect.gen(function*() {
      const game = open()
      const profile = watched ? yield* Profiler.attach(game, { maxTicks: 120 }) : undefined
      const start = performance.now()
      for (let i = 0; i < ticks; i++) {
        if (i % every === 0) game.post("0", { to: contract.name, tag: message._tag, body: message })
        yield* game.tick()
      }
      const us = (performance.now() - start) * 1000 / ticks
      if (profile) {
        const report = yield* profile.snapshot
        assert.equal(report.ticks.length, 120)
        assert.equal(report.ticks.at(-1)!.tick, ticks)
        assert.equal(report.summary.sampleErrors, 0)
      }
      return { us, checkpoint: game.checkpoint() }
    }))

  const plain: number[] = []
  const watched: number[] = []
  // Warm both paths, then alternate the order to reduce JIT and GC bias.
  for (let round = 0; round <= 8; round++) {
    const first = run(once(round % 2 === 0))
    const second = run(once(round % 2 !== 0))
    assert.equal(first.checkpoint, second.checkpoint)
    if (!round) continue
    plain.push(round % 2 ? first.us : second.us)
    watched.push(round % 2 ? second.us : first.us)
  }
  const median = (values: number[]) => {
    values.sort((a, b) => a - b)
    return (values[3]! + values[4]!) / 2
  }
  const a = median(plain), b = median(watched)
  console.log(
    `${name} · 8 × ${ticks} ticks · median µs/tick   plain ${a.toFixed(2)}   profiled ${b.toFixed(2)}` +
      `   delta ${(b - a).toFixed(2)}`
  )
}

compare({
  name: "Couriers",
  open: () => Session.run(Session.local(CouriersLogic, { seats: 1, seed: 123, props: { distance: 12 } })),
  contract: Couriers,
  message: new Dispatch({ parcel: "test", speed: 1 }),
  every: 6,
  ticks: 2000
})

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const physics = yield* Rapier2D.make(settings)
  const { PegDrop, PegDropLogic } = pegDrop(physics)
  compare({
    name: "PegDrop",
    open: () => Session.run(Session.local(PegDropLogic, { seats: 1, seed: 123 })),
    contract: PegDrop,
    message: new Drop({ x: 2, burst: true }),
    every: 90,
    ticks: 240
  })
})))
