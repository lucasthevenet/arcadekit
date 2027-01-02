import { Effect, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"

class Reset extends Message.make("Reset") {}
const Pad = Input.actions("Track", {
  Move: Input.axis(), Dash: Input.button()
})
class Aim extends Message.player("Track.Aim", { at: Schema.Finite }) {}
class CarRules extends Node.Service<CarRules>()("CarRules", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, x = yield* Node.state(0), ready = yield* Node.state(0)
    return { id, x: x.get, ready: ready.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.map(Player.each("Cars", CarRules), cars => ({ name: "Track", cars: cars.all }))
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], accepts: [Aim] })

class Title extends Node.Contract<Title>()("Title", { name: Schema.String }) {}
class Car extends Node.Contract<Car>()("Car", { x: Schema.Finite, ready: Schema.NullOr(Schema.Int) }) {}
class Rumour extends Node.Contract<Rumour>()("Rumour", { text: Schema.String }) {}
/** A contract without fields is for nodes that one implementation is swapped with another of. */
class Engine extends Node.Contract<Engine, { readonly power: Effect.Effect<number> }>()("Engine") {}

const listing = Replica.define({ name: "race", version: 1, input: Pad, accepts: [Aim], nodes: [Title, Car] })
const title = Replica.implement(Title, Track, ({ name }) => ({ name }))
const car = Replica.implement(Car, CarRules, ({ id, x, ready }, viewer) => ({ x, ready: viewer.is(id) ? ready : null }))
const plan = listing.project(TrackGame, [title, car])
export const room = Room.open(TrackGame, { name: "test", shows: plan })
// The listing stands for the match, so a page that has it needs nothing of the game.
const watching = Replica.watch("Race", listing, { at: Session.room("mint") })
declare const watched: Effect.Success<typeof watching>
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
interface Seen { readonly x: number; readonly ready: number | null }
export type Checks = [
  Check<Equal<Replica.DataOf<typeof Car>, Seen>>,
  Check<Equal<Effect.Success<ReturnType<typeof watched.all<typeof Car>>>, readonly Seen[]>>,
  // A follower asks each field, as it does in a match that the page runs.
  Check<Equal<Node.Observed<typeof Car>["ready"], Effect.Effect<number | null>>>
]
// An answer can be an Effect, and hide the node.
listing.project(TrackGame, [title, Replica.implement(Car, CarRules, ({ x }) => Effect.map(x, x => x > 5 ? null : { x, ready: null }))], { every: 2 })
// @ts-expect-error Car has no implementation, so nobody would be shown one
listing.project(TrackGame, [title])
// @ts-expect-error Nothing lists a rumour
listing.project(TrackGame, [title, car, Replica.implement(Rumour, Track, () => ({ text: "" }))])
// @ts-expect-error A field of the contract is missing
Replica.implement(Car, CarRules, ({ x }) => ({ x }))
// @ts-expect-error A contract has no such field, and nothing that it does not have is sent
Replica.implement(Title, Track, ({ name }) => ({ name, cars: 2 }))
// @ts-expect-error nor when an Effect answers with it
Replica.implement(Title, Track, ({ name }) => Effect.succeed({ name, cars: 2 }))
// @ts-expect-error A field has the type that the contract says
Replica.implement(Car, CarRules, ({ id, x }) => ({ x, ready: id }))
// @ts-expect-error Only a contract with fields can be sent
Replica.define({ name: "bad", version: 1, nodes: [Engine] })

class Hud extends Node.Service<Hud>()("Hud", { make: ({ x }: Node.Observed<typeof Car>) => Effect.succeed({ x }) }) {}
class Banner extends Node.Service<Banner>()("Banner", { make: ({ text }: Node.Observed<typeof Rumour>) => Effect.succeed({ text }) }) {}
class Ghost extends Node.Service<Ghost>()("Ghost", { make: ({ id }: Node.Observed<typeof CarRules>) => Effect.succeed({ id }) }) {}
export const follows = Effect.gen(function*() {
  yield* Node.follow(Car, Hud, { in: watched })
  yield* Seat.follow(Car, Hud, { in: watched })
  // @ts-expect-error This match never has a rumour
  yield* Node.follow(Rumour, Banner, { in: watched })
  // @ts-expect-error The nodes of the rules stay in the room
  yield* Node.follow(CarRules, Ghost, { in: watched })
  // @ts-expect-error nor are they in the data
  yield* watched.all(Rumour)
})
// @ts-expect-error A peer sends messages of players, and no other
Replica.define({ name: "bad", version: 1, accepts: [Reset], nodes: [Car] })
