/**
 * What the types of seats and of a page's `input` refuse. Every case is a compile error, so checking the types is the test:
 * a line under `@ts-expect-error` that starts to compile fails it.
 */
import { Context, Effect, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replica } from "arcadekit/replication"
import { Story } from "arcadekit/testing"

declare const element: Element
const runs = <A, E>(_: Effect.Effect<A, E, Scope.Scope>) => {}

const Pad = Input.actions("Pad", {
  Steer: Input.axis(), Boost: Input.button()
})
const PadKeys = Input.bind(Pad, { Steer: [Input.keys("KeyA", "KeyD")], Boost: [Input.key("Space")] })
class Pick extends Message.player("Pad.Pick", { slot: Schema.Int }) {}
const Keys = Input.actions("Keys", { Help: Input.button(), Back: Input.button() })
const DefaultKeys = Input.bind(Keys, { Help: [Input.key("KeyH")], Back: [Input.key("Escape")] })

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(Input.read(Pad), ({ Steer }) => x.update(x => x + Steer)))
    return { x: x.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Cars", Car)) }) {}
const Race = Node.simulation(Track, { input: [Pad] })

/** It asks for a seat in every way there is, and names none. */
class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*(car: Node.Observed<typeof Car>) {
    const { id } = yield* Seat.Me, me = yield* Player.Me, keys = yield* Input.bindings
    yield* Input.capture([Keys.Help])
    yield* Node.connect(Input.pressed(Keys.Help), () => keys.listen(Pad.Boost))
    yield* keys.change(Pad.Boost, Input.key("Space"), Input.pad("South"))
    yield* keys.change(Pad.Steer, Input.key("KeyA"), Input.key("KeyQ"))
    yield* keys.change(Pad.Steer, Input.padAxis("LeftX"), Input.padAxis("RightX"))
    // A screen with a row for each slot knows no more than that it is an action.
    for (const slot of (yield* Effect.forEach(keys.actions, keys.slots)).flat()) {
      yield* keys.listen(slot)
      yield* keys.change(slot.action, slot.source, Input.pointerDown())
    }
    // @ts-expect-error a stick is no key
    void keys.change(Pad.Steer, Input.key("KeyA"), Input.padAxis("LeftX"))
    // @ts-expect-error a key is no stick
    void keys.change(Pad.Steer, Input.padAxis("LeftX"), Input.key("KeyA"))
    // @ts-expect-error the end of an axis takes a key only
    void keys.change(Pad.Steer, Input.key("KeyA"), Input.pad("South"))
    // @ts-expect-error a button takes no stick
    void keys.change(Pad.Boost, Input.key("Space"), Input.padAxis("LeftX"))
    // @ts-expect-error a message has no key
    void keys.change(Pick, Input.key("Space"), Input.key("KeyK"))
    const seat: Seat.Id = id, player: Player.Id = me.id
    // @ts-expect-error a seat is no player
    const wrong: Player.Id = id
    // @ts-expect-error an axis cannot be pressed
    void Input.press(Pad.Steer)
    return { x: car.x, seat, player, wrong, boost: Input.press(Pad.Boost), pick: Seat.tell(new Pick({ slot: 1 })) }
  })
}) {}
class Result extends Node.Service<Result>()("Result", {
  make: Effect.fnUntraced(function*(_: { readonly match: Session.MatchOf<typeof Race> }) {
    return { slot: (yield* Player.Me).slot }
  })
}) {}
class Screen extends Node.Service<Screen>()("Screen", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Race", Race)
    yield* Seat.follow(Car, Hud, { in: match })
    yield* Seat.each("Results", Result, { in: match, props: () => ({ match }) })
    // @ts-expect-error the class needs its props
    yield* Seat.each("Bare", Result, { in: match })
    // @ts-expect-error a HUD for this class is given what a car offers, and a track has none of it
    yield* Seat.follow(Track, Hud, { in: match })
  })
}) {}
const ScreenView = Browser.node(Screen, h => h.main("race"))

// The layers have every action of the match and of the page, and nothing is left to ask for.
runs(Browser.run(ScreenView, element).pipe(Effect.provide(Input.layerSeats([{ controls: [DefaultKeys, PadKeys] }, { controls: [DefaultKeys, PadKeys] }]))))
runs(Browser.run(ScreenView, element).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys))))
runs(Story.run(ScreenView).pipe(Effect.provide(Input.layerSeats([{ controls: [DefaultKeys, PadKeys] }, { controls: [DefaultKeys, PadKeys] }]))))
runs(Browser.attach(ScreenView, element).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys))))
// @ts-expect-error the match hears nothing, because no layer has its actions
runs(Browser.run(ScreenView, element).pipe(Effect.provide(Input.layer(DefaultKeys))))
// @ts-expect-error the HUD waits for a key that no layer has
runs(Browser.run(ScreenView, element).pipe(Effect.provide(Input.layer(PadKeys))))
// @ts-expect-error no layer at all
runs(Browser.run(ScreenView, element))
// @ts-expect-error a story of a page says it too
runs(Story.run(ScreenView).pipe(Effect.provide(Input.layer(DefaultKeys))))
// @ts-expect-error every seat needs the controls of the match
runs(Browser.run(ScreenView, element).pipe(Effect.provide(Input.layerSeats([{ controls: [DefaultKeys, PadKeys] }, { controls: [DefaultKeys] }]))))
// Two layers add up, so a feature brings its own.
runs(Browser.run(ScreenView, element).pipe(Effect.provide([Input.layer(DefaultKeys), Input.layer(PadKeys)])))

// A whole game as a page.
const RaceView = Browser.node(Track, h => h.p("race"))
runs(Browser.run(Browser.game(Race, RaceView), element).pipe(Effect.provide(Input.layer(PadKeys))))
// @ts-expect-error the game listens to actions that no layer has
runs(Browser.run(Browser.game(Race, RaceView), element).pipe(Effect.provide(Input.layer(DefaultKeys))))

// A match that is only shown.
class SpotSync extends Replica.Sync<SpotSync>()("SpotSync", { x: Schema.Finite }) {}
const Watch = Replica.define({ name: "watch", version: 1, nodes: [SpotSync], input: { Boost: Pad.Boost }, accepts: [Pick] })
class Shown extends Node.Service<Shown>()("Shown", {
  make: Effect.gen(function*() {
    const match = yield* Replica.watch("Race", Watch, { at: Session.room("harbor") })
    return { spots: match.all(SpotSync) }
  })
}) {}
const ShownView = Browser.node(Shown, h => h.p("race"))
declare const transport: Context.Service.Shape<typeof Session.Transport>
const online = Effect.provideService(Session.Transport, transport)
runs(Browser.run(ShownView, element).pipe(Effect.provide(Input.layer(PadKeys)), online))
// @ts-expect-error the view lists a button that no layer has
runs(Browser.run(ShownView, element).pipe(Effect.provide(Input.layer(DefaultKeys)), online))
// @ts-expect-error the program still has to provide the way to the room
runs(Browser.run(ShownView, element).pipe(Effect.provide(Input.layer(PadKeys))))

/** A menu for one person. */
class Menu extends Node.Service<Menu>()("Menu", {
  make: Effect.gen(function*() {
    yield* Input.capture("all")
    yield* Node.connect(Input.pressed(Keys.Back), () => Node.free)
    yield* Node.process(Input.read(Keys))
    return { id: (yield* Seat.Me).id }
  })
}) {}
class Pause extends Node.Service<Pause>()("Pause", {
  make: Effect.gen(function*() {
    const menus = yield* Seat.group("Menus", Menu)
    yield* Node.connect(Seat.anyone.pressed(Keys.Help), ({ by }) => menus.spawn(by))
    yield* Seat.of(Seat.first).tell(new Pick({ slot: 2 }))
    // @ts-expect-error a page passes a message on, and hears none: its view calls a method of the node
    void Seat.anyone.told
    // @ts-expect-error nor does one seat hear any
    void Seat.of(Seat.first).told
    // @ts-expect-error a button is pressed
    void Seat.of(Seat.first).tell(Keys.Help)
    // @ts-expect-error a message is told
    void Seat.of(Seat.first).press(new Pick({ slot: 2 }))
    // @ts-expect-error a number that nobody checked is no seat
    void menus.spawn(1)
    // @ts-expect-error a player is no seat
    void menus.spawn("0" as Player.Id)
    // @ts-expect-error a page has seats, and only a match has players
    void Seat.of("0" as Player.Id)
  })
}) {}
class Told extends Node.Service<Told>()("Told", { make: Node.connect(Node.told(Pick), () => Effect.void) }) {}
// @ts-expect-error a page hears no message, whatever its branch: a view calls a method of the node
runs(Browser.run(Browser.node(Told, h => h.p("told")), element).pipe(Effect.provide(Input.layer(PadKeys))))
class Award extends Message.authority("Award") {}
class Said extends Message.make("Said") {}
const Held = Input.actions("Held", { Brake: Input.button(), Steer: Input.axis() })
const views = [
  Browser.node(Hud, h => h.button.on("click", new Pick({ slot: 1 })).children("Pick")),
  // @ts-expect-error a view speaks for a player, and not for the authority
  Browser.node(Hud, h => h.button.on("click", new Award()).children("Award")),
  // @ts-expect-error nor does it announce anything
  Browser.node(Hud, h => h.button.on("click", new Said()).children("Said")),
  // @ts-expect-error a message is made with its data
  Browser.node(Hud, h => h.button.on("click", Pick).children("Pick")),
  Browser.node(Hud, h => h.button.attrs(h.hold(Held.Brake)).children("Brake")),
  Browser.node(Hud, h => h.div.attrs({ class: "lever", ...h.hold(Held.Steer, { along: "y" }) })),
  // @ts-expect-error a button is only down or up, so it runs no way
  Browser.node(Hud, h => h.button.attrs(h.hold(Held.Brake, { along: "y" }))),
  // @ts-expect-error a message happens once, so there is nothing to hold
  Browser.node(Hud, h => h.button.attrs(h.hold(Pick))),
  // @ts-expect-error and an action is held by an element, and not by an event of it
  Browser.node(Hud, h => h.button.on("pointerdown", h.hold(Held.Brake)))
]
void views
const PauseView = Browser.node(Pause, h => h.p("pause"))
runs(Browser.run(PauseView, element).pipe(Effect.provide(Input.layer(DefaultKeys, PadKeys))))
const MenuView = Browser.node(Menu, h => h.p("menu"))
// @ts-expect-error a menu alone belongs to nobody
runs(Browser.run(MenuView, element).pipe(Effect.provide(Input.layer(DefaultKeys))))

/** Without a match nobody plays anybody. */
class Who extends Node.Service<Who>()("Who", { make: Player.Me }) {}
class Lost extends Node.Service<Lost>()("Lost", { make: Seat.each("Who", Who) }) {}
// @ts-expect-error only `Seat.each` with a match, and `Seat.follow`, say whom a seat plays
runs(Browser.run(Browser.node(Lost, h => h.p("lost")), element))

/** Whether somebody is there is known to the match, and a page asks the match. */
class There extends Node.Service<There>()("There", { make: Effect.asVoid(Node.every("1 second", Player.here)) }) {}
class Asks extends Node.Service<Asks>()("Asks", {
  make: Effect.flatMap(Session.add("Race", Race), match => Seat.each("There", There, { in: match }))
}) {}
// @ts-expect-error a page is no match
runs(Browser.run(Browser.node(Asks, h => h.p("there")), element).pipe(Effect.provide(Input.layer(PadKeys))))

/** A page is no match. */
class Crowd extends Node.Service<Crowd>()("Crowd", {
  make: Node.connect(Player.joined, () => Effect.void)
}) {}
// @ts-expect-error nobody joins a page
runs(Browser.run(Browser.node(Crowd, h => h.p("crowd")), element))

/** A game knows nothing of machines. */
class Seated extends Node.Service<Seated>()("Seated", { make: Seat.Me }) {}
// @ts-expect-error a seat belongs to a page
Session.run(Node.simulation(Seated))
class Presses extends Node.Service<Presses>()("Presses", {
  make: Effect.asVoid(Node.every("1 second", Input.press(Pad.Boost)))
}) {}
// @ts-expect-error a game cannot press a button
Session.run(Node.simulation(Presses, { input: [Pad], players: 1 }))
class Couch extends Node.Service<Couch>()("Couch", { make: Seat.each("Menus", Menu) }) {}
// @ts-expect-error a game has no seats
Session.run(Node.simulation(Couch, { input: [Keys] }))
class Demo extends Node.Service<Demo>()("Demo", { make: Input.drive(Pad, Effect.succeed({ Boost: true })) }) {}
class Stage extends Node.Service<Stage>()("Stage", { make: Effect.asVoid(Seat.each("Demos", Demo)) }) {}
// @ts-expect-error a bot plays in a match, and a page is none
runs(Browser.run(Browser.node(Stage, h => h.p("demo")), element).pipe(Effect.provide(Input.layer(PadKeys))))
