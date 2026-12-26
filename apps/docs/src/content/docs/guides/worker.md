---
title: "Worker simulation"
topics: [server, transport]
---

Host the session inside the worker and draw it in the page. `Transport.port(self)` turns the thread's own global into a connection, `SessionHost.host` runs the match on it, and `SessionHost.pace` is its clock. The page joins that match through `Session.Transport`, predicts locally and draws from the game it already runs.

Share the [track game](/guides/multiplayer/), room ID and signature between the page and the worker. This worker admits a single player.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"

declare const self: Transport.PortLike
const room = "practice"
const signature = "race/1"

const thread = Effect.scoped(Effect.gen(function*() {
  const link = yield* Transport.port(self)
  const host = yield* SessionHost.host(Session.online(TrackGame, { room, seats: 1 }), {
    match: room, signature, dt: 1 / 30, authority: "worker"
  })
  // The thread is the room: it holds the member and greets the page with its name.
  const seat = yield* host.admit({ player: "0" })
  yield* link.send(JSON.stringify({ player: seat.player, signature }))
  yield* seat.serve(link)
  yield* SessionHost.pace(host)
}))
```

One page or worker plays one member, and the name of that member comes from the thread, never from the page: the page reads it from the greeting and hands both the connection and the name to `Session.Transport`. Keep DOM input, activation and accessibility in the page. Sign both ends with the same `signature`, because two builds that disagree never share a session. Only text packets cross the port, so the same wire codec answers for a worker, a WebSocket and a test link. Closing the page's scope terminates the worker it owns.

Derive geometry from the state of the nodes in the page's view. For instance, position each car from its `x` coordinate without sending vertex buffers across the port. A hidden or paused page can fall behind the worker. When the page resumes, the client catches up to the room.

Run `pnpm run test:worker` for the Chromium page and its real worker thread, and `pnpm run bench:worker` to measure round trips through a local message channel.
