---
title: "Worker simulation"
topics: [server, transport]
---

Open the [room](/guides/server/) inside the worker and draw the match in the page. `Transport.port` turns the port between the two into a link. The page joins the room through `Session.Transport`, predicts locally and draws from the game it already runs.

Share the [track game](/guides/multiplayer/) and the name of the room between the page and the worker:

```ts
import { Effect, Layer } from "effect"
import { Session } from "arcadekit"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

const name = "practice"

// In the worker
declare const self: Transport.PortLike
const thread = Effect.scoped(Effect.gen(function*() {
  const link = yield* Transport.port(self)
  const room = yield* Room.open(TrackGame, { name })
  yield* Effect.forkScoped(Effect.flatMap(Room.greet(link), caller => room.admit(caller)))
  yield* Room.pace(room)
}))

// In the page, where the match is at `Session.room(name)`
const Threaded = Layer.succeed(Session.Transport, {
  connect: () => Effect.gen(function*() {
    const worker = new Worker(new URL("./thread.js", import.meta.url), { type: "module" })
    yield* Effect.addFinalizer(() => Effect.sync(() => worker.terminate()))
    return yield* Transport.port(worker)
  })
})
```

Nobody else can be at the other end of the port, so the worker lets the page in without a key. Keep DOM input, activation and accessibility in the page. The worker ends with the match, because the scope that `connect` runs in closes when the page leaves the room. Only text packets cross the port, as over a WebSocket.

Derive geometry from the state of the nodes on the page. For instance, position each car from its `x` coordinate without sending vertex buffers across the port. A hidden or paused page can fall behind the worker. When the page resumes, the client catches up to the room.

Run `pnpm run test:worker` for the Chromium page and its real worker thread, and `pnpm run bench:worker` to measure round trips through a local message channel.
