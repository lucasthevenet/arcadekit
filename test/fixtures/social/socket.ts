import { Deferred, Effect, Schedule } from "effect"
import type { NetAddress } from "effect/net"
import { RpcClient, RpcSerialization, RpcServer } from "effect/rpc"
import { Socket, SocketServer } from "effect/socket"
import type { Transport } from "arcadekit/transport"
import { Social } from "./social.ts"

// One text frame carries exactly one JSON packet. The endpoint is single-use.
function socket(link: Transport.Connection) {
  const decoder = new TextDecoder("utf-8", { fatal: true })
  function write(chunk: string | Uint8Array | Socket.CloseEvent) {
    if (Socket.isCloseEvent(chunk)) return link.close
    return link.send(typeof chunk === "string" ? chunk : decoder.decode(chunk)).pipe(
      Effect.mapError(cause => new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) }))
    )
  }
  return Socket.make({
    reader: Effect.acquireRelease(Effect.succeed({
      pull: link.receive.pipe(
        Effect.map(text => [text] as const),
        Effect.mapError(cause => new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) }))
      ),
      upgrade: Socket.SocketUpgradeError.unsupported
    }), () => link.close),
    writer: Effect.succeed({ write, writeAll: chunks => Effect.forEach(chunks, write, { discard: true }) })
  })
}

export const connect = (link: Transport.Connection) => Effect.gen(function*() {
  const protocol = yield* RpcClient.makeProtocolSocket({ retryPolicy: Schedule.recurs(0) }).pipe(
    Effect.provideService(Socket.Socket, socket(link)),
    Effect.provide(RpcSerialization.layerJson)
  )
  return yield* RpcClient.make(Social).pipe(Effect.provideService(RpcClient.Protocol, protocol))
})

// The application has already authenticated one WebSocket before selecting its RPC handlers.
export const serve = (link: Transport.Connection, address: NetAddress.SocketAddress) => Effect.scoped(
  Effect.gen(function*() {
    const disconnected = yield* Deferred.make<void>()
    const protocol = yield* RpcServer.makeProtocolSocketServer.pipe(
      Effect.provideService(SocketServer.SocketServer, {
        address, run: handle => Effect.ignore(handle(socket(link))).pipe(
          Effect.ensuring(Deferred.succeed(disconnected, undefined)), Effect.andThen(Effect.never)
        )
      }),
      Effect.provide(RpcSerialization.layerJson)
    )
    return yield* RpcServer.make(Social, { disableTracing: true }).pipe(
      Effect.provideService(RpcServer.Protocol, protocol), Effect.raceFirst(Deferred.await(disconnected))
    )
  })
)
