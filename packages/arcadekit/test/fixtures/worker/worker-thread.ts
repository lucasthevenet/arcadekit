/**
 * The worker thread of Little Current: a room with one page in it.
 *
 * This entry runs in a `DedicatedWorkerGlobalScope`, which is one end of the page's port. The page says on it what it wants
 * to play, and the thread lets it in, because nobody else can be at the other end.
 */
import { Effect } from "effect"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { room, ShoalGame } from "./worker.ts"

declare const self: Transport.PortLike

Effect.runFork(Effect.scoped(Effect.gen(function*() {
  const link = yield* Transport.port(self)
  const current = yield* Room.open(ShoalGame, { name: room })
  yield* Effect.forkScoped(Effect.flatMap(Room.greet(link), caller => current.admit(caller)))
  // `pace` is the match clock of this thread, and the only way it ever stops is by failing.
  yield* Room.pace(current)
})))
