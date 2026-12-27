/**
 * What the types of branches and controls refuse. Every case is a compile error, so checking the types is the test: a line
 * under `@ts-expect-error` that starts to compile fails it.
 */
import { Effect, type Option, Schema, type Scope } from "effect"
import { Input, Message, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Pad", {
  Move: Input.axis([Input.keys("KeyA", "KeyD")]), Fire: Input.button([Input.key("Space")])
})
class Pick extends Message.player("Pad.Pick", { slot: Schema.Int }) {}

/** It asks for an owner in every way there is, and names nobody. */
class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const { id, slot } = yield* Player.Me, x = yield* Node.state(slot)
    yield* Input.capture([Pad.Fire])
    yield* Node.connect(Input.pressed(Pad.Fire), () => x.set(0))
    yield* Node.connect(Node.told(Pick), pick => {
      const slot: number = pick.slot
      // @ts-expect-error the message has no such data
      void pick.size
      return x.set(slot)
    })
    // @ts-expect-error an axis has no press
    yield* Node.connect(Input.pressed(Pad.Move), () => Effect.void)
    yield* Node.process(Effect.gen(function*() {
      const values = yield* Input.read(Pad), move: number = values.Move, fire: boolean = values.Fire
      // @ts-expect-error a message is heard and not read
      void values.Pick
      if (yield* Player.here) yield* x.update(x => fire ? x : x + move)
    }))
    return { id, x: x.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", Car)
    const found: Effect.Effect<Option.Option<{ readonly id: Player.Id }>> = cars.of("a" as Player.Id)
    // @ts-expect-error a place is no player
    void cars.of(0)
    return { cars: cars.all, found }
  })
}) {}

// Nothing is left to ask for.
Session.run(Node.simulation(Track, { input: [Pad], accepts: [Pick] }))
// @ts-expect-error the game does not accept what its branches are told
Session.run(Node.simulation(Track, { input: [Pad] }))
// @ts-expect-error the game does not list the actions that its branches read
Session.run(Node.simulation(Track, { accepts: [Pick] }))
// @ts-expect-error a car alone belongs to nobody
Session.run(Node.simulation(Car, { input: [Pad] }))

class Alone extends Node.Service<Alone>()("Alone", {
  make: Effect.gen(function*() {
    yield* Input.capture([Pad.Fire])
    yield* Node.connect(Input.pressed(Pad.Fire), () => Effect.void)
    yield* Node.process(Input.read(Pad))
  })
}) {}
// All of a game for one player is theirs.
Session.run(Node.simulation(Alone, { input: [Pad], players: 1 }))
// @ts-expect-error with two players it says nothing of whose controls
Session.run(Node.simulation(Alone, { input: [Pad], players: 2 }))
declare const some: number
// @ts-expect-error nor with some number of them
Session.run(Node.simulation(Alone, { input: [Pad], players: some }))
// @ts-expect-error nor when it does not say how many
Session.run(Node.simulation(Alone, { input: [Pad] }))
// @ts-expect-error `Player.Me` is the owner of a branch, and is not known before somebody joins
Session.run(Node.simulation(Car, { input: [Pad], players: 1 }))

// Who else is there may differ when a node is made once more, so only a handler can ask.
const Nosy = Node.implement(Node.Contract<{ readonly Nosy: true }, void>()("Nosy"), { make: Effect.asVoid(Player.all) })
// @ts-expect-error `make` looks at the players
Session.run(Node.simulation(Nosy))
const Early = Node.implement(Node.Contract<{ readonly Early: true }, void>()("Early"), { make: Effect.asVoid(Input.read(Pad)) })
// @ts-expect-error `make` reads the controls
Session.run(Node.simulation(Early, { input: [Pad], players: 1 }))
const Checks = Node.implement(Node.Contract<{ readonly Checks: true }, void>()("Checks"), { make: Effect.asVoid(Player.here) })
class Checked extends Node.Service<Checked>()("Checked", { make: Player.each("Checks", Checks) }) {}
// @ts-expect-error `make` asks whether somebody is there
Session.run(Node.simulation(Checked))

const shown = <E>(page: Effect.Effect<never, E, Scope.Scope>) => Effect.runPromise(Effect.scoped(page))
// A page has no match around it, so the players of one are not there.
const Counting = Node.implement(Node.Contract<{ readonly Counting: true }, void>()("Counting"), { make: Node.process(Player.all) })
Session.run(Node.simulation(Counting))
// @ts-expect-error a page asks who is in the match
shown(Browser.run(Browser.node(Counting, h => h.div()), document.body))
class Garage extends Node.Service<Garage>()("Garage", { make: Player.each("Cars", Car) }) {}
// @ts-expect-error a page keeps a branch for each player
shown(Browser.run(Browser.node(Garage, h => h.div()), document.body))
class Hud extends Node.Service<Hud>()("Hud", { make: Node.process(Input.read(Pad)) }) {}
// @ts-expect-error nobody owns this part of the page
shown(Browser.run(Browser.node(Hud, h => h.div()), document.body))

class Tank extends Node.Service<Tank>()("Tank", {
  make: Effect.fn(function*({ colour }: { readonly colour: string }) {
    const shot = yield* Node.signal<number>()
    return { colour, shot }
  })
}) {}
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.gen(function*() {
    const arena = yield* Node.state(0)
    yield* Player.each("Tanks", Tank, {
      props: ({ slot }) => ({ colour: slot === 0 ? "red" : "blue" }),
      wire: ({ shot }, { id }) => Node.connect(shot, by => arena.set(by + id.length))
    })
    yield* Player.each("Later", Tank, { props: () => Effect.map(Player.all, all => ({ colour: String(all.length) })) })
    // @ts-expect-error a tank needs its colour
    yield* Player.each("Bare", Tank)
    // @ts-expect-error a colour is text
    yield* Player.each("Wrong", Tank, { props: () => ({ colour: 3 }) })
    const picked = yield* Player.group("Picked", Tank)
    yield* Node.connect(Player.anyone.told(Pick), ({ by, data }) => picked.spawn(by, { colour: String(data.slot) }))
    // @ts-expect-error a tank needs its colour here too
    yield* Node.connect(Player.joined, ({ id }) => picked.spawn(id))
    // @ts-expect-error a branch belongs to somebody
    yield* Node.connect(Player.joined, () => picked.spawn({ colour: "red" }))
    yield* Node.connect(Player.of("a" as Player.Id).told(Pick), ({ slot }) => arena.set(slot))
    // @ts-expect-error nobody presses a button for a player
    yield* Node.connect(Player.joined, () => Effect.flatMap(Player.of("a" as Player.Id).pressed(Pad.Fire), it => it.emit()))
  })
}) {}
Session.run(Node.simulation(Arena, { input: [Pad] }))

// A bot has the controls of the owner of its branch, and is held to them.
class Bot extends Node.Service<Bot>()("Bot", {
  make: Effect.gen(function*() {
    yield* Input.drive(Pad, Effect.gen(function*() {
      if (yield* Player.here) return undefined
      const { Move } = yield* Input.read(Pad)
      return { Move: -Move, Fire: true }
    }))
    yield* Player.drive(Effect.map(Player.here, here => here ? undefined : [new Pick({ slot: 1 })]))
    yield* Input.drive(Pad, Effect.succeed({}))
    // @ts-expect-error a button is down or up
    yield* Input.drive(Pad, Effect.succeed({ Fire: 1 }))
    // @ts-expect-error a message is no part of a group
    yield* Input.drive(Pad, Effect.succeed({ Pick: { slot: 1 } }))
    // @ts-expect-error there is no such action
    yield* Input.drive(Pad, Effect.succeed({ Mvoe: 1 }))
    // @ts-expect-error a bot decides now, because a tick cannot wait or fail
    yield* Input.drive(Pad, Effect.fail("no idea"))
  })
}) {}
class Ruled extends Message.authority("Ruled") {}
// @ts-expect-error a bot sends messages, and presses with `Input.drive`
Player.drive(Effect.succeed([Pad.Fire]))
// @ts-expect-error what the authority says comes from no player
Player.drive(Effect.succeed([new Ruled()]))
class Bots extends Node.Service<Bots>()("Bots", { make: Effect.asVoid(Player.each("Bots", Bot)) }) {}
Session.run(Node.simulation(Bots, { input: [Pad], accepts: [Pick] }), { fill: 4 })
// @ts-expect-error the game does not accept what the bot sends
Session.run(Node.simulation(Bots, { input: [Pad] }), { fill: 4 })
// @ts-expect-error the game does not list what the bot drives
Session.run(Node.simulation(Bots, { accepts: [Pick] }), { fill: 4 })
// @ts-expect-error a bot alone plays for nobody
Session.run(Node.simulation(Bot, { input: [Pad], accepts: [Pick] }))
class Told extends Node.Service<Told>()("Told", { make: Node.connect(Node.told(Pick), () => Effect.void) }) {}
Session.run(Node.simulation(Told, { accepts: [Pick], players: 1 }))
// @ts-expect-error a message of a player is heard in the branch of one, or with `Player.anyone`
Session.run(Node.simulation(Told, { accepts: [Pick] }))
class Demo extends Node.Service<Demo>()("Demo", { make: Input.drive(Pad, Effect.succeed({ Fire: true })) }) {}
Session.run(Node.simulation(Demo, { input: [Pad], players: 1 }))
// @ts-expect-error a room decides itself how many players it keeps
Session.room("bay", { fill: 4 })
