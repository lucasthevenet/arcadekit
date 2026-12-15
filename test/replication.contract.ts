import { Schema, type Effect, type Scope } from "effect"
import { Replica } from "arcadekit/replication"
import { ServerHost } from "arcadekit/server"
import type { Transport } from "arcadekit/transport"
import { Race } from "../examples/multiplayer.ts"
import { Rally } from "../examples/server.ts"

const contract = Replica.define({
  name: "race", version: 1, entity: Schema.Finite, shared: Schema.Int, owner: Schema.String,
  interpolate: (a, b, t) => a + (b - a) * t
})
const plan = Replica.project(Race, contract, {
  shared: state => state.tick, owner: (state, slot) => String(state.model.ready[slot]),
  entities: () => Race.players, id: id => id,
  interest: (_, slot) => id => slot === null || id === slot,
  entity: (id, state) => state.model[id]
})
declare const link: Transport.Connection
const opening = Replica.player(contract, Race, "mint", link)
declare const player: Effect.Success<typeof opening>
const watch = Replica.spectator(contract, link)
declare const spectator: Effect.Success<typeof watch>
player.send(12, { input: { move: 1 }, commands: ["dash"] })
ServerHost.open(Race, {}, { match: "test", replication: plan })
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Services<typeof opening>, Scope.Scope>>,
  Check<Equal<Effect.Error<typeof watch>, Replica.Failure | Transport.Failure>>,
  Check<Equal<typeof player.latest.owner, string | undefined>>,
  Check<Equal<typeof spectator.latest.owner, undefined>>,
  Check<Equal<typeof player.latest.entities[number]["value"], number>>
]
// @ts-expect-error A spectator has no send capability
spectator.send(1)
// @ts-expect-error Only declared slots can send inputs
Replica.player(contract, Race, "orange", link)
// @ts-expect-error The client preserves command types
player.send(1, { commands: ["jump"] })
// @ts-expect-error The client preserves input types
player.send(2, { input: { move: false } })
// @ts-expect-error A projection cannot be installed on a different game
ServerHost.open(Rally, {}, { match: "test", replication: plan })
// @ts-expect-error A private schema requires a private projection
Replica.project(Race, contract, { shared: () => 0, entities: () => [], id: () => "", interest: () => () => true, entity: () => 0 })
Replica.project(Race, contract, {
  owner: () => "ok", shared: () => 0, entities: () => Race.players, id: id => id, interest: () => () => true,
  // @ts-expect-error The entity projection must match the declared wire type
  entity: id => id
})
