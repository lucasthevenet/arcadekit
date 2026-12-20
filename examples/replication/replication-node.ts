import { randomInt, randomUUID } from "node:crypto"
import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Expedition, survey } from "./replication.ts"

export async function onlinePage() {
  const file = await readFile("dist/replication.html", "utf8")
  return file.replace("<title>", '<meta name="reef-server" content="/reef"><title>')
}

/** A shared demonstration match. Use authenticated Rooms memberships for persistent player identities. */
export const listen = (http: Server) => Effect.gen(function*() {
  const server = yield* ServerHost.start(Expedition, {}, {
    match: randomUUID(), seed: randomInt(1, 0x7fffffff), confirmationDelay: 1, replication: survey
  })
  const run = yield* FiberSet.makeRuntime()
  const sockets = yield* Effect.acquireRelease(
    Effect.sync(() => new WebSocketServer({ server: http, path: "/reef", maxPayload: 65_536, perMessageDeflate: false })),
    wss => Effect.sync(() => {
      for (const client of wss.clients) client.terminate()
      wss.close()
    })
  )
  sockets.on("connection", (socket, request) => {
    const watch = new URL(request.url!, "http://localhost").searchParams.has("watch")
    run(Effect.scoped(Effect.gen(function*() {
      const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536 })
      const member = watch ? undefined : yield* server.claim().pipe(
        Effect.catchTag("ClaimRejected", () => Effect.succeed(undefined)))
      yield* link.send(member?.player ?? "spectator")
      if (member) yield* member.serve(link)
      else yield* server.spectate(link)
    })).pipe(
      Effect.catch(error => error._tag === "TransportFailure" && error.reason === "closed"
        ? Effect.void : Effect.logWarning(error._tag))
    ))
  })
  return server
})
