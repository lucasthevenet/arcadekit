/**
 * What the types of `Session.add`, `Replica.watch` and `Session.run` refuse. Every case is a compile error, so checking the
 * types is the test: a line under `@ts-expect-error` that starts to compile fails it.
 */
import { type Context, Effect, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"

declare const element: Element
declare const transport: Context.Service.Shape<typeof Session.Transport>
const online = Effect.provideService(Session.Transport, transport)
const runs = <A, E>(_: Effect.Effect<A, E, Scope.Scope>) => {}

const Pad = Input.actions("Pad", { Fan: Input.button() })
const PadKeys = Input.bind(Pad, { Fan: [Input.key("Space")] })
class Play extends Message.player("Pad.Play", { card: Schema.Int }) {}
class HandSync extends Replica.Sync<HandSync>()("HandSync", { cards: Schema.Array(Schema.Int) }) {}
const View = Replica.define({ name: "View", version: 1, input: Pad, accepts: [Play], nodes: [HandSync] })
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Node.told(Play), ({ card }) => cards.update(all => all.filter(it => it !== card)))
    yield* HandSync.add("Sync", { cards: cards.get })
    return { size: Effect.map(cards.get, all => all.length) }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fn(function*({ stake }: { readonly stake: number }) {
    yield* Player.each("Hands", Hand)
    return { stake }
  })
}) {}
const Cards = Node.simulation(Table, { accepts: [Play] })
const props = { stake: 5 }

type Needs<T> = T extends Effect.Effect<any, any, infer R> ? R : never
const has = <R>() => <A, E, Has>(_: [R] extends [Has] ? Effect.Effect<A, E, Has> : never) => {}
const lacks = <R>() => <A, E, Has>(_: [R] extends [Has] ? never : Effect.Effect<A, E, Has>) => {}

declare const place: Session.Place
// Only a match that may be in a room needs the way there.
lacks<Session.Transport>()(Session.add("Match", Cards, { props }))
lacks<Session.Transport>()(Session.add("Match", Cards, { props, at: Session.here({ seed: 3 }) }))
has<Session.Transport>()(Session.add("Match", Cards, { props, at: Session.room("harbor") }))
has<Session.Transport>()(Session.add("Match", Cards, { props, at: place }))
lacks<Session.Transport>()(Replica.watch("Match", View, { game: Cards, props }))
has<Session.Transport>()(Replica.watch("Match", View, { game: Cards, props, at: place }))
has<Session.Transport>()(Replica.watch("Match", View, { at: Session.room("harbor") }))
export type Both = Needs<ReturnType<typeof Session.room>>

// @ts-expect-error the game needs its props, wherever it runs
void Session.add("Match", Cards)
// @ts-expect-error and so does the one behind a view
void Replica.watch("Match", View, { game: Cards })
// @ts-expect-error a view alone has no rules, so nothing can run at home
void Replica.watch("Match", View, { at: Session.here() })
// @ts-expect-error it has to say which room
void Replica.watch("Match", View)
// @ts-expect-error a seat is a `Seat.Id`, and not any number
void Session.add("Match", Cards, { props, playing: Effect.succeed([0]) })
// @ts-expect-error `playing` says which seats play, and `seats` was how many
void Session.add("Match", Cards, { props, at: Session.here(), seats: Effect.succeed(1) })
// @ts-expect-error a pass is JSON
void Session.room("harbor", { pass: () => "secret" })
void Session.add("Match", Cards, { props, playing: Effect.succeed([Seat.first]) })

class Fan extends Node.Service<Fan>()("Fan", {
  make: Effect.fnUntraced(function*({ size }: Node.Observed<typeof Hand>) { return { size } })
}) {}
class Open extends Node.Service<Open>()("Open", {
  make: Effect.fnUntraced(function*({ cards }: Node.Observed<typeof HandSync>) { return { cards } })
}) {}
/** One screen for any place. */
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const match = yield* Replica.watch("Match", View, { game: Cards, props, at })
    // @ts-expect-error nobody can ask the game behind a view
    void match.read
    // @ts-expect-error a match that is only shown has none of the nodes of the game
    void Seat.follow(Hand, Fan, { in: match })
    // @ts-expect-error and so nobody follows them
    void Node.follow(Hand, Fan, { in: match })
    void Seat.follow(HandSync, Open, { in: match })
    void Node.follow(HandSync, Open, { in: match })
    void Seat.follow(Hand, Fan, { in: yield* Session.add("Open", Cards, { props }) })
    yield* Seat.each("Hands", Held, { in: match, props: () => ({ match }) })
    const hands: Effect.Effect<readonly { readonly cards: readonly number[] }[]> = match.all(HandSync)
    return { hands }
  })
}) {}
class Held extends Node.Service<Held>()("Held", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Replica.Watched<typeof View.nodes> }) {
    yield* Node.process(match.all(HandSync))
    return { seat: (yield* Seat.Me).id }
  })
}) {}
const ScreenView = Browser.node(Screen, h => h.p("cards"))
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(Effect.provide(Input.layer(PadKeys)), online))
// @ts-expect-error the place may be a room, so the program provides the way there
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(Effect.provide(Input.layer(PadKeys))))
// @ts-expect-error the page samples nothing that the view lists
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(online))

const match = Session.run(Cards, { props, people: 2, fill: 3, record: true })
runs(match)
declare const running: Effect.Success<typeof match>
export const stake: number = running.read(table => table.stake)
// @ts-expect-error the game needs its props here too
void Session.run(Cards, { people: 2 })
