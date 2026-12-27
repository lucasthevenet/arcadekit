import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CourtGame, room } from "./server.ts"

export async function onlinePage() {
  const file = await readFile("dist/server.html", "utf8")
  return file.replace("<title>", '<meta name="rally-server" content="/play"><title>')
}

/**
 * One shared court. It is empty until a page comes, and the court plays the side that nobody has. A third page watches,
 * and plays as soon as one of the two leaves.
 *
 * The room records, so the match can be replayed or verified afterwards from the server's own tape.
 */
export const listen = (http: Server) =>
  Effect.gen(function*() {
    const court = yield* Room.open(CourtGame, { name: room, confirmationDelay: 2, record: true })
    yield* Effect.forkScoped(Effect.orDie(Room.pace(court)))
    const run = yield* FiberSet.makeRuntime()
    const sockets = yield* Effect.acquireRelease(
      Effect.sync(() =>
        new WebSocketServer({ server: http, path: "/play", maxPayload: 65_536, perMessageDeflate: false })
      ),
      wss =>
        Effect.sync(() => {
          for (const client of wss.clients) client.terminate()
          wss.close()
        })
    )
    sockets.on("connection", socket => {
      run(Effect.scoped(Effect.gen(function*() {
        const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 24 })
        // Without a key nobody comes back, so a player leaves with the socket and the court plays that side again.
        yield* court.admit(yield* Room.greet(link), { wait: true })
      })).pipe(
        Effect.catch(error =>
          error._tag === "TransportFailure" && error.reason === "closed" ? Effect.void : Effect.logWarning(error._tag)
        )
      ))
    })
    return court
  })
