import { Effect, Option, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"

class Reset extends Message.make("Reset") {}
const Pad = Input.actions("Track", {
  Move: Input.axis(), Dash: Input.button()
})
class Aim extends Message.player("Track.Aim", { at: Schema.Finite }) {}

class TrackSync extends Replica.Sync<TrackSync>()("TrackSync", { name: Schema.String }) {}
class CarSync extends Replica.Sync<CarSync>()("CarSync", { x: Schema.Finite, gear: Schema.OptionFromNullOr(Schema.Int) }) {}
class RumourSync extends Replica.Sync<RumourSync>()("RumourSync", { text: Schema.String }) {}

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, x = yield* Node.state(0)
    // A field is an Effect, or a value that stays.
    const said = yield* CarSync.add("Sync", { x: x.get, gear: Option.none() }, {
      visibleTo: viewer => viewer.is(id) ? true : Effect.map(x.get, x => x < 5), every: 2
    })
    return { id, said }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    yield* Player.each("Cars", Car)
    yield* TrackSync.add("Sync", { name: "Track" }, { visibleTo: "owner" })
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad], accepts: [Aim] })

const listing = Replica.define({ name: "race", version: 1, input: Pad, accepts: [Aim], nodes: [TrackSync, CarSync], every: 2 })
export const room = Room.open(TrackGame, { name: "test", shows: listing })
// The listing stands for the match, so a page that has it needs nothing of the game.
const watching = Replica.watch("Race", listing, { at: Session.room("mint") })
declare const watched: Effect.Success<typeof watching>
declare const inside: Effect.Success<ReturnType<typeof Car.make>>
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
interface Seen { readonly x: number; readonly gear: Option.Option<number> }
interface Asked { readonly x: Effect.Effect<number>; readonly gear: Effect.Effect<Option.Option<number>> }
export type Checks = [
  Check<Equal<Replica.DataOf<typeof CarSync>, Seen>>,
  Check<Equal<Effect.Success<ReturnType<typeof watched.all<typeof CarSync>>>, readonly Seen[]>>,
  // A follower asks each field, whether the page runs the match or is only shown it, and so does the node that adds it.
  Check<Equal<Node.Observed<typeof CarSync>, Asked>>,
  Check<Equal<typeof inside.said, Asked>>
]
// @ts-expect-error A field is missing
CarSync.add("Sync", { x: 1 })
// @ts-expect-error A field has the type that its schema says
TrackSync.add("Sync", { name: 1 })
// @ts-expect-error whether it is asked or stays
TrackSync.add("Sync", { name: Effect.succeed(1) })
// @ts-expect-error It says nothing but its fields
TrackSync.add("Sync", { name: "Track", deck: 1 })
// @ts-expect-error There is no such audience
TrackSync.add("Sync", { name: "Track" }, { visibleTo: "friends" })
// @ts-expect-error Only a synchronizer can be sent
Replica.define({ name: "bad", version: 1, nodes: [Car] })

// A rule may ask for a node above, and a game that has none there is out of scope.
class Night extends Node.Contract<Night, { readonly dark: Effect.Effect<boolean> }>()("Night") {}
class Owl extends Node.Service<Owl>()("Owl", {
  make: Effect.asVoid(RumourSync.add("Sync", { text: "hoo" }, { visibleTo: () => Effect.flatMap(Night, night => night.dark) }))
}) {}
const Forest = Node.implement(Night, { make: Effect.as(Owl.add("Owl"), { dark: Effect.succeed(true) }) })
void Room.open(Node.simulation(Forest), { name: "forest" })
// @ts-expect-error Nothing above this owl has a night
void Room.open(Node.simulation(Owl), { name: "owl" })

class Hud extends Node.Service<Hud>()("Hud", { make: ({ x }: Node.Observed<typeof CarSync>) => Effect.succeed({ x }) }) {}
class Banner extends Node.Service<Banner>()("Banner", { make: ({ text }: Node.Observed<typeof RumourSync>) => Effect.succeed({ text }) }) {}
class Ghost extends Node.Service<Ghost>()("Ghost", { make: ({ id }: Node.Observed<typeof Car>) => Effect.succeed({ id }) }) {}
export const follows = Effect.gen(function*() {
  yield* Node.follow(CarSync, Hud, { in: watched })
  yield* Seat.follow(CarSync, Hud, { in: watched })
  // The same one follows them in a match that the page runs, and there every other node can be followed too.
  const own = yield* Session.add("Own", TrackGame)
  yield* Node.follow(CarSync, Hud, { in: own })
  yield* Node.follow(Car, Ghost, { in: own })
  // @ts-expect-error This match never has a rumour
  yield* Node.follow(RumourSync, Banner, { in: watched })
  // @ts-expect-error The rules stay in the room
  yield* Node.follow(Car, Ghost, { in: watched })
  // @ts-expect-error nor are they in the data
  yield* watched.all(RumourSync)
})
// @ts-expect-error A peer sends messages of players, and no other
Replica.define({ name: "bad", version: 1, accepts: [Reset], nodes: [CarSync] })
