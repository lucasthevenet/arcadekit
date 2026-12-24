import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet, type Scope } from "effect"
import { WebSocketServer } from "ws"
import { Session } from "arcadekit"
import { SessionHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { hz, ReefLogic, room, signature, survey } from "./replication.ts"

export async function onlinePage() {
  const file = await readFile("dist/replication.html", "utf8")
  return file.replace("<title>", '<meta name="reef-server" content="/dive"><title>')
}

/**
 * One survey, hosted here. `replication: survey` is what makes every connection a projected one: the host never sends
 * a checkpoint or a commit of the tree, only the chart it made for that connection's own member. A page that asks to
 * watch is served without a seat, and is told nothing about either pilot's orders.
 */
export const listen = (http: Server): Effect.Effect<SessionHost.Host, never, Scope.Scope> =>
  Effect.gen(function*() {
    const host = yield* SessionHost.host(Session.online(ReefLogic, { room, seats: 1 }), {
      match: room, signature, authority: "reef", maxPlayers: 2, dt: 1 / hz, confirmationDelay: 2,
      replication: survey, record: true
    })
    yield* Effect.forkScoped(Effect.orDie(SessionHost.pace(host)))
    const run = yield* FiberSet.makeRuntime()
    const sockets = yield* Effect.acquireRelease(
      Effect.sync(() =>
        new WebSocketServer({ server: http, path: "/dive", maxPayload: 65_536, perMessageDeflate: false })
      ),
      wss =>
        Effect.sync(() => {
          for (const client of wss.clients) client.terminate()
          wss.close()
        })
    )
    sockets.on("connection", (socket, request) => {
      const watching = new URL(request.url ?? "/", "http://reef").searchParams.has("watch")
      run(Effect.scoped(Effect.gen(function*() {
        const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 24 })
        const seat = watching ? undefined
          : yield* host.admit().pipe(Effect.catchTag("SeatRejected", () => Effect.succeed(undefined)))
        yield* link.send(JSON.stringify({ match: room, signature, player: seat?.player ?? null }))
        // The seat lives as long as this socket: closing it releases the member and the reef sails that submarine.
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
