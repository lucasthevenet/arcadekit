import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Transport } from "arcadekit/transport"
import { club } from "./rooms-service.ts"

export async function onlinePage() {
  const html = await readFile("dist/rooms.html", "utf8")
  return html.replace("<title>", '<meta name="cup-server" content="/club"><title>')
}

export const listen = (http: Server) => Effect.gen(function*() {
  const { serve, rooms } = yield* club
  const run = yield* FiberSet.makeRuntime()
  const sockets = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ server: http, path: "/club", maxPayload: 8192, perMessageDeflate: false })),
    wss => Effect.sync(() => {
      for (const client of wss.clients) client.terminate()
      wss.close()
    })
  )
  sockets.on("connection", socket => {
    run(Effect.scoped(Effect.flatMap(
      Transport.webSocket(socket, { capacity: 24, maxPacketBytes: 8192 }), serve
    )))
  })
  return rooms
})
