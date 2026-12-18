import type { Effect, Scope } from "effect"
import { Input } from "arcadekit"
import { ClientHost } from "arcadekit/client"
import { Multiplayer } from "arcadekit/multiplayer"
import { ServerHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { Ranked, type Scores } from "../examples/race/ranked.ts"

interface Device { readonly device: unique symbol }
interface Credentials { readonly token: unique symbol }
declare const connect: Effect.Effect<Transport.Connection, "auth", Credentials | Scope.Scope>
declare const input: Effect.Effect<{ boost: boolean }, "unplugged", Device>
const game = Multiplayer.define(Ranked, { maxPlayers: 2, input: { boost: Input.button() } })
const match = { match: "A", players: ["A", "B"] } as const
const server = ServerHost.start(game, { runId: "x" }, match)
const joining = ClientHost.join(game, { ...match, player: "A", connect }, { input })
declare const online: Effect.Success<typeof joining>
online.read(s => s.model)
online.prediction.read(s => s.predicted.model)
type Check<T extends true> = T
type Equal<A, B> = [A, B] extends [B, A] ? true : false
export type Checks = [
  Check<Equal<Effect.Services<typeof server>, Scope.Scope | Scores>>,
  Check<Equal<Effect.Services<typeof joining>, Scope.Scope | Device | Credentials>>,
  Check<Equal<Effect.Error<typeof joining>, ClientHost.JoinError | "auth">>,
  Check<Equal<Effect.Error<typeof online.awaitExit>, ClientHost.Error | "unplugged">>
]
// @ts-expect-error server must supply the roster
ServerHost.start(game, { runId: "x" }, { match: "A" })
// @ts-expect-error managed clients own the clock
online.advance
// @ts-expect-error player is outside this assignment
ClientHost.join(game, { ...match, player: "C", connect })
// @ts-expect-error prediction requires its own capability
online.read(s => s.predicted.model)
