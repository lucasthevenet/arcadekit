import assert from "node:assert/strict"
import { Effect } from "effect"
import { Command } from "arcadekit/commands"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  let completed = 0
  const owner = yield* Command.open<number>(n => { completed += n })
  const req = Command.make("read", Effect.succeed(1)).pipe(Command.parallel("read", { limit: 8 }))
  const start = performance.now()
  for (let i = 0; i < 50; i++) {
    for (let j = 0; j < 100; j++) yield* owner.run(req)
    while (yield* owner.pending) yield* Effect.yieldNow
  }
  assert.equal(completed, 5000)
  console.log({ completed, ms: performance.now() - start })
})))
