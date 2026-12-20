import type WebSocket from "ws"
import { type Effect, type Scope } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"
import { ServerHost } from "arcadekit/server"
import { Transport } from "arcadekit/transport"
import { Ranked, type Scores, type Unavailable } from "../examples/race/ranked.ts"

const rules = Multiplayer.bind(Multiplayer.define(Ranked, {
  maxPlayers: 2
}), ["north", "south"])
const started = ServerHost.start(rules, { runId: "1" }, { match: "ranked" })
declare const host: Effect.Success<typeof started>
declare const peer: Transport.Connection
declare const accepted: WebSocket
Transport.webSocket(accepted)
Transport.webSocket(new globalThis.WebSocket("wss://example.org/play"))
const reservation = host.claim({ player: "north" })
declare const member: Effect.Success<typeof reservation>
member.serve(peer)
// @ts-expect-error a slot label grants no connection authority
host.serve("north", peer)
Replay.record(host)
type Check<A extends true> = A
type Equal<A, B> = [A, B] extends [B, A] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof started>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Error<typeof host.awaitExit>, Unavailable | ServerHost.AdvanceError>>
]
// @ts-expect-error The fixed clock has a single driver
host.advance
// @ts-expect-error Server-bound player IDs follow the multiplayer definition
host.claim({ player: "stranger" })
// @ts-expect-error A hosted scene still requires its props
ServerHost.open(rules, {}, { match: "ranked" })
// @ts-expect-error A packet is a text frame
peer.send(new Uint8Array())
// @ts-expect-error Clients cannot submit arbitrary input directly to the host
host.receive("north", "packet")
