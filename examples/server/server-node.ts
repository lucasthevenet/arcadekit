import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CourtLogic, room } from "./server.ts"

export async function onlinePage() {
  const file = await readFile("dist/server.html", "utf8")
  return file.replace("<title>", '<meta name="rally-server" content="/play"><title>')
}

const signature = "rally-bay/1"

/**
 * One shared court. The match starts with a single member and the room admits the second when a page arrives, so a
 * side nobody holds is played by the court itself. A third page watches, because the room has no seat left for it.
 *
 * The host records, so the match can be replayed or verified afterwards from the server's own tape.
 */
export const listen = (http: Server) =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(Session.online(CourtLogic, { room, seats: 1 }), {
      match: room, signature, authority: "bay", maxPlayers: 2, dt: 1 / 30, confirmationDelay: 2, record: true
    })
    yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(host)))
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
        const seat = yield* host.admit().pipe(Effect.catchTag("SeatRejected", () => Effect.succeed(undefined)))
        yield* link.send(JSON.stringify({ match: room, signature, player: seat?.player ?? null }))
        // The seat lives as long as this socket: closing it releases the member, and the court plays that side again.
        if (seat) yield* seat.serve(link)
        else yield* host.serve(null, link)
        yield* Effect.callback<void>(resume => {
          socket.once("close", () => resume(Effect.void))
        })
      })).pipe(
        Effect.catch(error =>
          error._tag === "TransportFailure" && error.reason === "closed" ? Effect.void : Effect.logWarning(error._tag)
        )
      ))
    })
    return host
  })
