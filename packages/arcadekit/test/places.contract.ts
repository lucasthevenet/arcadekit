/**
 * What the types of `Session.add` and `Session.run` refuse. Every case is a compile error, so checking the
 * types is the test: a line under `@ts-expect-error` that starts to compile fails it.
 */
import { type Context, Effect, type Option, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

declare const element: Element
declare const transport: Context.Service.Shape<typeof Session.Transport>
const online = Effect.provideService(Session.Transport, transport)
const runs = <A, E>(_: Effect.Effect<A, E, Scope.Scope>) => {}

const Pad = Input.actions("Pad", { Fan: Input.button() })
const PadKeys = Input.bind(Pad, { Fan: [Input.key("Space")] })
class Play extends Message.player("Pad.Play", { card: Schema.Int }) {}
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const cards = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Node.told(Play), ({ card }) => cards.update(all => all.filter(it => it !== card)))
    return { cards: cards.get }
  })
}) {}
class Table extends Node.Service<Table>()("Table", {
  make: Effect.fn(function*({ stake }: { readonly stake: number }) {
    yield* Player.each("Hands", Hand)
    return { stake }
  })
}) {}
const Cards = Node.simulation(Table, { input: [Pad], accepts: [Play] })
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
export type Both = Needs<ReturnType<typeof Session.room>>

// @ts-expect-error the game needs its props, wherever it runs
void Session.add("Match", Cards)
// @ts-expect-error a seat is a `Seat.Id`, and not any number
void Session.add("Match", Cards, { props, playing: Effect.succeed([0]) })
// @ts-expect-error `playing` says which seats play, and `seats` was how many
void Session.add("Match", Cards, { props, at: Session.here(), seats: Effect.succeed(1) })
// @ts-expect-error a pass is JSON
void Session.room("harbor", { pass: () => "secret" })
void Session.add("Match", Cards, { props, playing: Effect.succeed([Seat.first]) })

class Fan extends Node.Service<Fan>()("Fan", {
  make: Effect.fnUntraced(function*({ cards }: Node.Observed<typeof Hand>) { return { cards } })
}) {}
/** One screen for any place. */
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    const match = yield* Session.add("Match", Cards, { props, at })
    void Seat.follow(Hand, Fan, { in: match })
    yield* Seat.each("Hands", Held, { in: match, props: () => ({ match }) })
    const stake: Effect.Effect<Option.Option<number>> = match.read(table => table.stake)
    return { stake }
  })
}) {}
class Held extends Node.Service<Held>()("Held", {
  make: Effect.fnUntraced(function*({ match }: { readonly match: Session.MatchOf<typeof Cards> }) {
    yield* Node.process(match.read(table => table.stake))
    return { seat: (yield* Seat.Me).id }
  })
}) {}
const ScreenView = Browser.node(Screen, h => h.p("cards"))
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(Effect.provide(Input.layer(PadKeys)), online))
// @ts-expect-error the place may be a room, so the program provides the way there
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(Effect.provide(Input.layer(PadKeys))))
// @ts-expect-error the page samples nothing that the game lists
runs(Browser.run(ScreenView, element, { props: { at: Session.here() } }).pipe(online))

const match = Session.run(Cards, { props, people: 2, fill: 3, record: true })
runs(match)
declare const running: Effect.Success<typeof match>
export const stake: number = running.read(table => table.stake)
// @ts-expect-error the game needs its props here too
void Session.run(Cards, { people: 2 })
