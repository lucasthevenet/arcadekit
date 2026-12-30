import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { ReefGame, room } from "./secrets.ts"

export async function onlinePage() {
  const file = await readFile("dist/secrets.html", "utf8")
  return file.replace("<title>", '<meta name="reef-server" content="/dive"><title>')
}

/** One survey. Each page is told what its own pilot may know, and one that only watches what everybody may. */
export const listen = (http: Server) =>
  Effect.gen(function*() {
    const reef = yield* Room.open(ReefGame, { name: room, confirmationDelay: 2, record: true })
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
