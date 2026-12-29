import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CountGame } from "./attention.ts"

/** A room that each player may pause for a minute. */
export const serve = (http: Server) => Effect.gen(function*() {
  const room = yield* Room.open(CountGame, { name: "harbor", pause: { seconds: 60 } })
  yield* Effect.forkScoped(Effect.orDie(Room.pace(room)))
  const run = yield* FiberSet.makeRuntime()
  const sockets = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ server: http, path: "/play" })),
    all => Effect.sync(() => {
      for (const client of all.clients) client.terminate()
      all.close()
    })
  )
  sockets.on("connection", socket => run(Effect.ignore(Effect.scoped(Effect.gen(function*() {
    const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 64 })
    yield* room.admit(yield* Room.greet(link), { wait: true })
  })))))
  return room
})
