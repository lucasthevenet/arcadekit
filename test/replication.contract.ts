import { Effect, type Option, Schema } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import type { SessionHost } from "arcadekit/server"

class Reset extends Message.make("Reset") {}
const Pad = Input.actions("Track", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Dash: Input.button(), Aim: Input.choice({ at: Schema.Finite })
})
const Cars = Schema.Struct({ mint: Schema.Finite, ready: Schema.Int })
class Track extends Node.Service<Track>()("Track", {
  make: () => Effect.map(Node.state<typeof Cars.Type>({ mint: 0, ready: 0 }), cars => cars.get)
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], shows: { model: Cars, read: cars => cars } })

const contract = Replica.define({
  name: "race", version: 1, input: Pad, entity: Schema.Finite, shared: Schema.Int, owner: Schema.String
})
const plan = contract.project(TrackGame, {
  shared: commit => commit.tick, owner: (commit, { member }) => `${member} ${commit.model.ready}`,
  entities: () => ["mint" as const], id: id => id, interest: () => () => true, entity: (id, commit) => commit.model[id]
})
export const options: SessionHost.Options = { match: "test", signature: "1", replication: plan }
// The view stands for the match, so a page that has it needs nothing of the game.
const watching = Session.add("Race", Session.replica(contract, { room: "mint" }))
declare const watched: Effect.Success<typeof watching>
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
export type Checks = [
  Check<Equal<Effect.Success<typeof watched.model>, Option.Option<Replica.View<number, number, string>>>>
]
contract.project(TrackGame, {
  // A projection may ask the game itself, private parts included.
  shared: commit => commit.read(cars => Effect.map(cars, cars => cars.ready)), owner: () => "ok",
  entities: () => [], id: () => "", interest: () => () => true, entity: () => 0
})
// @ts-expect-error A private schema requires a private projection
contract.project(TrackGame, { shared: () => 0, entities: () => [], id: () => "", interest: () => () => true, entity: () => 0 })
contract.project(TrackGame, {
  owner: () => "ok", shared: () => 0, entities: () => ["mint" as const], id: id => id, interest: () => () => true,
  // @ts-expect-error The entity projection must match the declared wire type
  entity: id => id
})
// @ts-expect-error What a peer tells the authority is input, so a replica names no messages
Replica.define({ name: "bad", version: 1, accepts: [Reset], shared: Schema.Int })
