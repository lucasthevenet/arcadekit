import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ChartView, ReefGame, room } from "./replication.ts"

export async function onlinePage() {
  const file = await readFile("dist/replication.html", "utf8")
  return file.replace("<title>", '<meta name="reef-server" content="/dive"><title>')
}

/**
 * One survey. `shows: ChartView` is what keeps it secret: the room never sends the game itself, only the chart it made for the
 * pilot of each page. A page that comes to watch, or that finds both stations taken, is told nothing of either pilot's
 * orders.
 */
export const listen = (http: Server) =>
  Effect.gen(function*() {
    const reef = yield* Room.open(ReefGame, { name: room, shows: ChartView, confirmationDelay: 2, record: true })
    yield* Effect.forkScoped(Effect.orDie(Room.pace(reef)))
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
    sockets.on("connection", socket => {
      run(Effect.scoped(Effect.gen(function*() {
        const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 24 })
        // A pilot leaves with the page. Whoever watches because the stations are taken gets the next one that is free.
        yield* reef.admit(yield* Room.greet(link), { wait: true })
      })).pipe(
        Effect.catch(error =>
          error._tag === "TransportFailure" && error.reason === "closed" ? Effect.void : Effect.logWarning(error._tag)
        )
      ))
    })
    return reef
  })
