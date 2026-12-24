---
title: "Worker simulation"
topics: [server, transport]
---

Host the session inside the worker and draw it in the page. `Transport.port(self)` turns the thread's own global into a connection, `SessionHost.host` runs the match on it, and `SessionHost.pace` is its clock. The page joins that match through `Session.Transport`, predicts locally and draws from the model it already has. The library tests run [a worker entry](../../../../../../test/fixtures/worker/worker-thread.ts) and [its page](../../../../../../test/fixtures/worker/worker-view.ts). `worker.ts` holds [the scene both import](../../../../../../test/fixtures/worker/worker.ts).

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CurrentLogic, room, signature } from "./worker.ts"

declare const self: Transport.PortLike

const thread = Effect.scoped(Effect.gen(function*() {
  const link = yield* Transport.port(self)
  const host = yield* SessionHost.host(Session.online(CurrentLogic, { room, seats: 1 }), {
    match: room, signature, dt: 1 / 30, authority: "current"
  })
  // The thread is the room: it holds the member and greets the page with its name.
  const seat = yield* host.admit({ player: "0" })
  yield* link.send(JSON.stringify({ player: seat.player, signature }))
  yield* seat.serve(link)
  yield* SessionHost.pace(host)
}))
```

One page or worker plays one member, and the name of that member comes from the thread, never from the page: the page reads it from the greeting and hands both the connection and the name to `Session.Transport`. Keep DOM input, activation and accessibility in the page. Sign both ends with the same `signature`, because two builds that disagree never share a session. Only text packets cross the port, so the same wire codec answers for a worker, a WebSocket and a test link. Closing the page's scope terminates the worker it owns.

Drawing stays in the page. A scene's view reads the model of the commit it draws, so derived geometry, such as the fish that follow the head of a shoal, belongs in a pure function the view calls, not in a buffer sent across the port. A page that stops ticking, because it was hidden or paused, falls behind and then follows the room by itself, so a match is current again when the player returns.

Run `pnpm run test:worker` for the Chromium page and its real worker thread, and `pnpm run bench:worker` to measure round trips through a local message channel.
