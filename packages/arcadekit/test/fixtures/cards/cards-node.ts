import { readFile } from "node:fs/promises"
import type { Server } from "node:http"
import { Effect, FiberSet } from "effect"
import { WebSocketServer } from "ws"
import { Room } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { CardGame, dealt } from "./cards.ts"
import { room } from "./cards-contract.ts"

export async function onlinePage() {
  const file = await readFile("dist/cards.html", "utf8")
  return file.replace("<title>", '<meta name="card-server" content="/table"><title>')
}

/** One table for two. Whoever comes third watches until a chair is free. */
export const listen = (http: Server, order: readonly number[]) =>
  Effect.gen(function*() {
    const table = yield* Room.open(CardGame, { name: room, props: { order }, shows: dealt })
    yield* Effect.forkScoped(Effect.orDie(Room.pace(table)))
    const run = yield* FiberSet.makeRuntime()
    const sockets = yield* Effect.acquireRelease(
      Effect.sync(() => new WebSocketServer({ server: http, path: "/table", maxPayload: 65_536, perMessageDeflate: false })),
      wss => Effect.sync(() => {
        for (const client of wss.clients) client.terminate()
        wss.close()
      })
    )
    sockets.on("connection", socket => {
      run(Effect.scoped(Effect.gen(function*() {
        const link = yield* Transport.webSocket(socket, { maxPacketBytes: 65_536, capacity: 24 })
        yield* table.admit(yield* Room.greet(link), { wait: true })
      })).pipe(Effect.ignore))
    })
    return table
  })
