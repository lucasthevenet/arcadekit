import * as Clock from "effect/Clock"
import * as Effect from "effect/Effect"
import * as Tick from "../Tick.js"

/** Run `advance` at the clock's fixed rate. It returns false to give up the rest of a late frame. */
export function drive<E, R>(clock: Tick.Fixed, options: Tick.Options, advance: Effect.Effect<boolean, E, R>) {
  return Effect.gen(function*() {
    const driver = Tick.driver(clock, options)
    const start = yield* Clock.monotonicTimeNanos
    driver.advance(0)
    let wait = 1000 / clock.hz
    while (true) {
      yield* Effect.sleep(Math.max(1, Math.ceil(wait)))
      const timing = driver.advance(Number((yield* Clock.monotonicTimeNanos) - start) / 1e6)
      for (let i = 0; i < timing.steps; i++) if (!(yield* advance)) break
      wait = (1 - timing.alpha) * 1000 / clock.hz
    }
  })
}
