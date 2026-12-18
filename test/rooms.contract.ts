import type { Effect, Scope } from "effect"
import { Input } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Rooms, SessionAuth } from "arcadekit/rooms"
import { Replay } from "arcadekit/replay"
import { Ranked, type Scores, type Unavailable } from "../examples/race/ranked.ts"

const rules = Multiplayer.bind(Multiplayer.define(Ranked, {
  maxPlayers: 2, input: { go: Input.button() }
}), ["one", "two"])
interface Accounts { readonly accounts: unique symbol }
declare const authenticate: SessionAuth.Verify<{ token: string }, "expired", Accounts>
const opening = Rooms.open(rules, { runId: "a" }, { teams: { one: "red", two: "blue" }, authenticate })
declare const directory: Effect.Success<typeof opening>
const joining = directory.matchmake({ token: "demo" }, { pool: "ranked", team: "blue" })
declare const member: Effect.Success<typeof joining>
const viewer = Multiplayer.spectator(rules, "snapshot")
declare const spectator: Effect.Success<typeof viewer>
Replay.record(spectator)
member.invite({ role: "spectator" })
member.setTeam("red")
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope | Scores | Accounts>>,
  Check<Equal<Effect.Error<typeof joining>, "expired" | Rooms.Failure>>,
  Check<Unavailable extends Effect.Error<typeof member.awaitEnd> ? true : false>,
  Check<Equal<Effect.Services<typeof viewer>, Scope.Scope>>
]
// @ts-expect-error All player slots need a team
Rooms.open(rules, { runId: "a" }, { teams: { one: "red" }, authenticate })
// @ts-expect-error Rooms preserve required scene props
Rooms.open(rules, {}, { teams: { one: "red", two: "blue" }, authenticate })
// @ts-expect-error The verifier requires an object with a token
directory.create("raw")
// @ts-expect-error Unknown team
member.setTeam("green")
// @ts-expect-error Spectators have no input capability
spectator.step()
// @ts-expect-error A spectator has no simulation player
spectator.player
// @ts-expect-error Reconnecting requires both authentication and the seat secret
directory.reconnect({ token: "demo" })
