/** What the types of a replica infer and refuse. A line under `@ts-expect-error` that starts to compile fails the type check. */
import { Context, Effect, type Option, Schema } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Interest, Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { CardGame, dealt } from "./fixtures/cards/cards.ts"
import { TableView } from "./fixtures/cards/cards-contract.ts"
import { sorted } from "./fixtures/cards/cards-sorted.ts"
import { MoorGame, seen } from "./fixtures/fog.ts"
import { MoorView, Walk } from "./fixtures/fog-contract.ts"
import { lingering } from "./fixtures/fog-lingering.ts"

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Needs<T> = T extends Effect.Effect<any, any, infer R> ? R : never
const yes = <_ extends true>() => {}
const needs = <R>() => <A, E, Has>(_: [R] extends [Has] ? Effect.Effect<A, E, Has> : never) => {}
const lacks = <R>() => <A, E, Has>(_: [R] extends [Has] ? never : Effect.Effect<A, E, Has>) => {}

// The class of a contract is the type of its views.
type Table = Replica.View<typeof TableView>
yes<Equal<Table["owner"], { readonly cards: readonly number[]; readonly down: number | null } | undefined>>()
yes<Equal<Table["entities"], readonly { readonly id: string; readonly value: never }[]>>()
yes<Equal<typeof TableView.key, "Table">>()
export const same = (view: Table): TableView => view

class Reset extends Message.make("Reset") {}
// @ts-expect-error a page sends messages of players, and no other
Replica.Contract("bad", { version: 1, accepts: [Reset], shared: Schema.Int })

// A service that a projection asks for is asked of the room, and of a page that runs the match at home.
class Names extends Context.Service<Names, { readonly of: (slot: number) => number }>()("Names") {}
const Count = Replica.Contract("Count", { version: 1, shared: Schema.Int })
const counted = Replica.implement(Count, CardGame, { shared: ({ left }) => Effect.flatMap(left, n => Effect.map(Names, ({ of }) => of(n))) })
needs<Names>()(Room.open(CardGame, { name: "a", shows: counted }))
needs<Names>()(Room.open(CardGame, { name: "a", shows: Replica.deliver(counted, { every: 2 }) }))
lacks<Names>()(Room.open(CardGame, { name: "a", shows: dealt }))
needs<Names>()(Replica.add("A", counted))
lacks<Names>()(Replica.add("A", Count, { at: Session.room("a") }))
// The view stands for the match, so a page that has it still has to listen to its controls.
needs<Session.Samples<typeof Walk.X.id>>()(Replica.add("A", MoorView, { at: Session.room("a") }))
// @ts-expect-error a room shows its own game
void Room.open(MoorGame, { name: "a", props: { beasts: [] }, shows: dealt })

// What is the same for everybody cannot ask who is shown it.
// @ts-expect-error `shared` is in no branch of a player
Replica.implement(Count, CardGame, { shared: () => Effect.map(Player.Me, ({ slot }) => slot) })
// @ts-expect-error and it does not know who looks
Replica.implement(Count, CardGame, { shared: () => Effect.map(Interest.Viewer, ({ player }) => player?.slot ?? 0) })
const spot = { id: String, value: (x: number) => ({ x, y: 0 }) }
Replica.implement(MoorView, MoorGame, {
  shared: () => null, owner: () => 0, interest: () => Interest.all,
  // @ts-expect-error neither do the things that there are
  entities: { ...spot, from: () => Effect.map(Interest.Viewer, ({ player }) => [player?.slot ?? 0]) }
})
Replica.implement(MoorView, MoorGame, {
  shared: () => null, owner: () => 0, entities: { ...spot, from: () => [1] },
  // @ts-expect-error a spectator is no player, so only `Interest.player` has one
  interest: () => Effect.map(Player.Me, () => () => true)
})
// @ts-expect-error a projection reads a commit, and has nothing of its own to keep
Replica.implement(Count, CardGame, { shared: () => Effect.flatMap(Node.state(0), count => count.get) })

// A projection has the parts that its contract has.
// @ts-expect-error a private part needs something that makes it
Replica.implement(TableView, CardGame, { shared: () => ({ left: 0, trick: [], seats: [] }) })
// @ts-expect-error and a view without one takes none
Replica.implement(Count, CardGame, { shared: () => 0, owner: () => 0 })
// @ts-expect-error entities need an interest, so nobody gets them all by mistake
Replica.implement(MoorView, MoorGame, { shared: () => null, owner: () => 0, entities: { ...spot, from: () => [1] } })
Replica.implement(MoorView, MoorGame, {
  shared: () => null, owner: () => 0, interest: () => Interest.all,
  // @ts-expect-error what is told of one is what the contract says
  entities: { from: () => [1], id: String, value: x => x }
})
// Interest knows what the entities are, and its parts need not ask for the same.
const near = Replica.implement(MoorView, MoorGame, {
  shared: () => null, owner: () => 0,
  entities: { from: ({ beasts }) => beasts, id: ({ name }) => name, value: () => ({ x: 0, y: 0 }) },
  interest: _ => Interest.any(
    Interest.everybody(({ name }) => name === "fox"),
    Interest.player(Effect.map(Names, ({ of }) => ({ name }) => name === String(of(1))))
  )
})
needs<Names>()(Room.open(MoorGame, { name: "a", props: { beasts: [] }, shows: near }))

// Both halves of a match say whose word they are, and have the same views.
const watching = Replica.add("Table", TableView, { at: Session.room("a"), present: [sorted] })
declare const match: Effect.Success<typeof watching>
yes<Equal<Effect.Success<typeof match.shown.first>, Option.Option<TableView>>>()
yes<Equal<typeof match.shown, typeof match.confirmed>>()
yes<Equal<Needs<typeof match.shown.own>, Player.Me>>()
yes<Equal<typeof match, Replica.Match<typeof TableView>>>()

// A presentation is of one contract, and changes what the view says and not whose it is.
Replica.add("Moor", seen, { props: { beasts: [] }, present: [lingering(3), lingering(9)] })
// @ts-expect-error a beast is no card
Replica.add("Table", dealt, { present: [lingering(3)] })
// @ts-expect-error nothing makes it the view of another tick
Replica.present(MoorView, () => ({ tick }) => ({ tick: tick + 1 }))
// @ts-expect-error nor something that the contract does not know
Replica.present(MoorView, () => () => ({ owner: "here" }))

export const controls = Input.bind(Walk, { X: [Input.keys("KeyA", "KeyD")] })
