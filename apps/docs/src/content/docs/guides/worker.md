---
title: "Worker simulation"
topics: [worker]
---

Install `WorkerHost.serve(scene, self, { project, draw })` inside a dedicated worker. The project function receives the committed scene state and an optional reusable buffer. The drawing hook runs only when an `OffscreenCanvas` was supplied. See [the worker entry](../../../../../../examples/worker/worker-thread.ts) and [the host](../../../../../../examples/worker/worker-view.ts).

```ts
import { Effect } from "effect"
import { WorkerHost } from "arcadekit/worker"
import { Current, Turn } from "./examples/worker/worker.ts"

const advance = Effect.scoped(Effect.gen(function*() {
  const port = new Worker(new URL("./worker-thread.js", import.meta.url), { type: "module" })
  const host = yield* WorkerHost.open(Current, port, { props: {}, seed: 12 })
  const frame = yield* host.step({ messages: [new Turn()] }, host.initial.buffer)
  return { tick: frame.tick, events: frame.events, checkpoint: yield* host.checkpoint }
}))
```

This driver runs one fixed-tick scene. Keep DOM input, activation and accessibility on the host. Supply the same `build` on both ends. The handshake checks protocol, scene, version and clock. Worker protocol 4 carries encoded child facts in `frame.childEvents`. Bump the game build when changing dynamically selected scenes. Start from props and optional prepared data or from `{ checkpoint }`. Pass `canvas.transferControlToOffscreen()` once as the `canvas` option for worker drawing. Returning a buffer to `step` transfers ownership and detaches it on the sender. Keep one request outstanding. Timeouts and interrupted requests close the port because commit status is unknown. Scope closure terminates the owned worker.

Run `pnpm run test:worker` to compare local simulation with a Chromium worker and exercise both drawing paths. `pnpm run bench:worker` measures round trips through a local message channel.
