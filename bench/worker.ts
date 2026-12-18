import assert from "node:assert/strict"
import { Effect } from "effect"
import { WorkerHost } from "arcadekit/worker"
import { Current, project } from "../examples/worker/worker.ts"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const { port1, port2 } = new MessageChannel()
  const detach = WorkerHost.serve(Current, port1, { project })
  yield* Effect.addFinalizer(() => Effect.sync(() => { detach(); port1.close() }))
  const host = yield* WorkerHost.open(Current, port2, { props: {} })
  let result = host.initial
  const start = performance.now()
  for (let i = 0; i < 1000; i++) result = yield* host.step({}, result.buffer)
  assert.equal(result.tick, 1000)
  console.log({ frames: 1000, bytesPerFrame: result.buffer!.byteLength, messageChannelMs: performance.now() - start })
})))
