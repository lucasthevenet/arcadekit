import { Effect, Queue } from "effect"
import type { Multiplayer } from "arcadekit/multiplayer"
import { Serve, type Court, type Player } from "./server.ts"

/** Keep one press while joining. The player ticket handles retries after submission. */
export const serveInput = Effect.gen(function*() {
  const presses = yield* Queue.dropping<Serve>(1)
  return {
    press: () => { Queue.offerUnsafe(presses, new Serve()) },
    next: (player: Multiplayer.RemotePlayer<typeof Court.spec, Player>) =>
      Queue.take(presses).pipe(Effect.flatMap(message => player.send(message)))
  }
})
