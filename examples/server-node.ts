import { randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Rally, type Player } from "./server.ts"

export async function onlinePage() {
  const file = await readFile("dist/server.html", "utf8")
  return file.replace("<title>", '<meta name="rally-server" content="/play"><title>')
}

/** One shared court. The server assigns a free paddle before sending the match snapshot. */
export const listen = (http: Server) => Effect.gen(function*() {
  const server = yield* ServerHost.start(Rally, {}, {
    match: randomUUID(), seed: 17, confirmationDelay: 2, inputBudget: 16, sendCapacity: 16
  })
  const assigned = new Set<Player>()
  const run = yield* FiberSet.makeRuntime()
  const sockets = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ server: http, path: "/play", maxPayload: 65_536, perMessageDeflate: false })),
    wss => Effect.sync(() => {
      for (const client of wss.clients) client.terminate()
      wss.close()
    })
  )
  sockets.on("connection", socket => {
    const player = Rally.players.find(id => !assigned.has(id))
    if (!player) {
      socket.on("error", () => socket.terminate())
      socket.send("full")
      socket.close(1013, "Court full")
      return
    }
    assigned.add(player)
    run(Effect.scoped(Effect.gen(function*() {
      const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 24 })
      yield* link.send(JSON.stringify({ match: server.match, player }))
      yield* server.serve(player, link)
    })).pipe(
      Effect.catch(error => error._tag === "TransportFailure" && error.reason === "closed"
        ? Effect.void : Effect.logWarning(error._tag)),
      Effect.ensuring(Effect.sync(() => { assigned.delete(player) }))
    ))
  })
  return server
})
