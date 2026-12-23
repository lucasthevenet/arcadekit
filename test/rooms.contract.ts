import type { Effect, Scope } from "effect"
import { Schema } from "effect"
import type { Policy } from "arcadekit"
import { Message, Scene, Session } from "arcadekit"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "../examples/rooms/directory.ts"

export class Scored extends Message.make("Scored", { points: Schema.Int }) {}
const Ranked = Scene.simulation({
  name: "Ranked",
  props: Schema.Struct({ runId: Schema.String }),
  model: Schema.Struct({ points: Schema.Int }),
  emits: [Scored]
})
const rules = Ranked.logic({ init: () => ({ points: 0 }) })

interface Scores { readonly scores: unique symbol }
interface Unavailable { readonly _tag: "Unavailable" }
interface Accounts { readonly accounts: unique symbol }
declare const authenticate: SessionAuth.Verify<{ token: string }, "expired", Accounts>
/** A policy of the match carries both what the host needs and how the match can end. */
declare const ranking: Policy.Authority<Unavailable, Scores>
const opening = Rooms.open(at => Session.online(rules, { ...at, props: { runId: "a" } }), {
  teams: ["red", "blue"], authenticate, server: { signature: "ranked/1", policies: [ranking] }
})
declare const directory: Effect.Success<typeof opening>
const joining = directory.matchmake({ token: "demo" }, { pool: "ranked", team: "blue" })
declare const member: Effect.Success<typeof joining>
member.invite({ role: "spectator" })
member.setTeam("red")
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope | Scores | Accounts>>,
  Check<Equal<Effect.Error<typeof joining>, "expired" | Rooms.Failure>>,
  Check<Unavailable extends Effect.Error<typeof member.awaitEnd> ? true : false>,
  // A seat is a place in the roster, so a view names one by number and never by a member of its own.
  Check<Equal<Effect.Success<typeof member.read>["members"][number]["role"], "player" | "spectator">>
]
// @ts-expect-error Rooms preserve required scene props
Rooms.open(at => Session.online(rules, at), { teams: ["red", "blue"], authenticate, server: { signature: "ranked/1" } })
Rooms.open(at => Session.online(rules, { ...at, props: { runId: "a" } }), {
  teams: ["red"],
  authenticate,
  // @ts-expect-error The match is named after the room, never by its caller
  server: { signature: "ranked/1", match: "fixed" }
})
// @ts-expect-error The verifier requires an object with a token
directory.create("raw")
// @ts-expect-error Unknown team
member.setTeam("green")
// @ts-expect-error Reconnecting requires both authentication and the seat secret
directory.reconnect({ token: "demo" })
