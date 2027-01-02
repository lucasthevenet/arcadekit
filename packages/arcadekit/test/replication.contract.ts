import { Effect, Option, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"

class Reset extends Message.make("Reset") {}
const Pad = Input.actions("Track", {
  Move: Input.axis(), Dash: Input.button()
})
class Aim extends Message.player("Track.Aim", { at: Schema.Finite }) {}

class Title extends Node.Contract<Title>()("Title", { name: Schema.String }) {}
class Car extends Node.Contract<Car>()("Car", { x: Schema.Finite, ready: Replica.owner(Schema.Int) }) {}
class Rumour extends Node.Contract<Rumour>()("Rumour", { text: Schema.String }) {}
/** A contract without fields is for nodes that one implementation is swapped with another of. */
class Engine extends Node.Contract<Engine, { readonly power: Effect.Effect<number> }>()("Engine") {}

// The rules offer the plain value of a secret, and whatever else they like.
const CarRules = Node.implement(Car, {
  make: Effect.gen(function*() {
    const { id } = yield* Player.Me, x = yield* Node.state(0), ready = yield* Node.state(0)
    yield* Replica.visibleTo(viewer => viewer.is(id) ? true : Effect.map(x.get, x => x < 5))
    return { id, x: x.get, ready: ready.get }
  })
})
const Track = Node.implement(Title, {
  make: Effect.map(Player.each("Cars", CarRules), cars => ({ name: Effect.succeed("Track"), cars: cars.all }))
})
const TrackGame = Node.simulation(Track, { input: [Pad], accepts: [Aim] })

const listing = Replica.define({ name: "race", version: 1, input: Pad, accepts: [Aim], nodes: [Title, Car], every: 2 })
export const room = Room.open(TrackGame, { name: "test", shows: listing })
// The listing stands for the match, so a page that has it needs nothing of the game.
const watching = Replica.watch("Race", listing, { at: Session.room("mint") })
declare const watched: Effect.Success<typeof watching>
declare const inside: Effect.Success<ReturnType<typeof CarRules.make>>
type Equal<A, B> = [A, B] extends [B, A] ? true : false
type Check<A extends true> = A
interface Seen { readonly x: number; readonly ready: Option.Option<number> }
export type Checks = [
  Check<Equal<Replica.DataOf<typeof Car>, Seen>>,
  Check<Equal<Effect.Success<ReturnType<typeof watched.all<typeof Car>>>, readonly Seen[]>>,
  // A follower asks each field, whether the page runs the match or is only shown it. A secret may not be there.
  Check<Equal<Node.Observed<typeof Car>, { readonly x: Effect.Effect<number>; readonly ready: Effect.Effect<Option.Option<number>> }>>,
  // In the game it always is.
  Check<Equal<typeof inside.ready, Effect.Effect<number>>>,
  Check<Equal<Node.Observed<typeof CarRules>["ready"], Effect.Effect<number>>>
]
// @ts-expect-error A field of the contract is missing
Node.implement(Car, { make: Effect.succeed({ x: Effect.succeed(1) }) })
// @ts-expect-error A field has the type that the contract says
Node.implement(Title, { make: Effect.succeed({ name: Effect.succeed(1) }) })
// @ts-expect-error and it is an Effect, which a page asks again for every tick
Node.implement(Title, { make: Effect.succeed({ name: "Track" }) })
// @ts-expect-error The rules know a secret, so they have no Option to offer
Node.implement(Car, { make: Effect.succeed({ x: Effect.succeed(1), ready: Effect.succeed(Option.some(1)) }) })
// @ts-expect-error Only a contract with fields can be sent
Replica.define({ name: "bad", version: 1, nodes: [Engine] })

// A rule may ask for a node above, and a game that has none there is out of scope.
class Night extends Node.Contract<Night, { readonly dark: Effect.Effect<boolean> }>()("Night") {}
const Owl = Node.implement(Rumour, {
  make: Effect.as(Replica.visibleTo(() => Effect.flatMap(Night, night => night.dark)), { text: Effect.succeed("hoo") })
})
const Forest = Node.implement(Night, { make: Effect.as(Owl.add("Owl"), { dark: Effect.succeed(true) }) })
void Room.open(Node.simulation(Forest), { name: "forest" })
// @ts-expect-error Nothing above this owl has a night
void Room.open(Node.simulation(Owl), { name: "owl" })

class Hud extends Node.Service<Hud>()("Hud", { make: ({ x }: Node.Observed<typeof Car>) => Effect.succeed({ x }) }) {}
class Banner extends Node.Service<Banner>()("Banner", { make: ({ text }: Node.Observed<typeof Rumour>) => Effect.succeed({ text }) }) {}
class Ghost extends Node.Service<Ghost>()("Ghost", { make: ({ id }: Node.Observed<typeof CarRules>) => Effect.succeed({ id }) }) {}
export const follows = Effect.gen(function*() {
  yield* Node.follow(Car, Hud, { in: watched })
  yield* Seat.follow(Car, Hud, { in: watched })
  // The same one follows them in a match that the page runs, and there the class of the rules can be followed too.
  const own = yield* Session.add("Own", TrackGame)
  yield* Node.follow(Car, Hud, { in: own })
  yield* Node.follow(CarRules, Ghost, { in: own })
  // @ts-expect-error This match never has a rumour
  yield* Node.follow(Rumour, Banner, { in: watched })
  // @ts-expect-error The rules stay in the room
  yield* Node.follow(CarRules, Ghost, { in: watched })
  // @ts-expect-error nor are they in the data
  yield* watched.all(Rumour)
})
// @ts-expect-error A peer sends messages of players, and no other
Replica.define({ name: "bad", version: 1, accepts: [Reset], nodes: [Car] })
