/**
 * The worker thread of Little Current: it hosts the session and paces it.
 *
 * This entry runs in a `DedicatedWorkerGlobalScope`, which is one end of the page's port. The thread is the room: it
 * names the member and the page plays it, so the page never names a member of its own.
 */
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CurrentLogic, room, signature } from "./worker.ts"

declare const self: Transport.PortLike

Effect.runFork(Effect.scoped(Effect.gen(function*() {
  const link = yield* Transport.port(self)
  const host = yield* SessionHost.host(Session.online(CurrentLogic, { room, seats: 1 }), {
    match: room, signature, dt: 1 / 30, authority: "current"
  })
  const seat = yield* host.admit({ player: "0" })
  // The page learns which member it plays from this greeting, before the session's own start packet follows it.
  yield* link.send(JSON.stringify({ player: seat.player, signature }))
  yield* seat.serve(link)
  // `pace` is the match clock of this thread, and the only way it ever stops is by failing.
  yield* SessionHost.pace(host)
})))
