/**
 * What the types of nodes, sessions and views refuse. Every case is a compile error, so checking the types is the test: a
 * line under `@ts-expect-error` that starts to compile fails it.
 */
import { Context, Effect, type Layer, Option, Schema, type Scope } from "effect"
import { Input, Message, Node, Node2D, Player, Policy, Seat, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Quat } from "arcadekit/math"
import { Body, Body2D, type Physics2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", {
  Move: Input.axis(), Fire: Input.button()
})
const PadKeys = Input.bind(Pad, { Move: [Input.keys("KeyA", "KeyD")], Fire: [Input.key("Space")] })
class Pick extends Message.player("Pad.Pick", { slot: Schema.Int }) {}
class Boom extends Message.make("Boom", { size: Schema.Int }) {}
class Award extends Message.authority("Award", { points: Schema.Int }) {}

class Arena extends Node.Contract<Arena, { readonly shake: (by: number) => Effect.Effect<void> }>()("Arena") {}

class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    yield* Node.connect(Player.of(player).pressed(Pad.Fire), () => Effect.flatMap(Arena, arena => arena.shake(1)))
    yield* Node.connect(Player.of(player).told(Pick), pick => {
      const slot: number = pick.slot
      // @ts-expect-error the message has no such data
      void pick.size
      return Effect.succeed(slot)
    })
    // @ts-expect-error an axis has no press
    yield* Node.connect(Player.of(player).pressed(Pad.Move), () => Effect.void)
    yield* Node.process(Effect.gen(function*() {
      const values = yield* Player.of(player).read(Pad)
      const move: number = values.Move, fire: boolean = values.Fire
      // @ts-expect-error the group has no such action
      void values.Horn
      // @ts-expect-error a message is heard and not read
      void values.Pick
      return [move, fire]
    }))
    return { aim: Node2D.pose }
  })
}) {}

const arena = Node.implement(Arena, {
  make: Effect.fnUntraced(function*({ size }: { readonly size: number }) {
    const guns = yield* Node.group("Guns", Gun)
    yield* Node.connect(Player.joined, ({ id: player }) => guns.spawn({ player }))
    // @ts-expect-error a gun needs a player
    yield* Node.connect(Player.joined, () => guns.spawn())
    return { shake: by => Effect.asVoid(Effect.succeed(by * size)), guns: guns.all }
  })
})

// A game lists the input and the messages of players, and then nothing is left to ask for.
export const game = Session.run(Node.simulation(arena, { input: [Pad], accepts: [Pick] }), { props: { size: 3 } })
// @ts-expect-error the root needs its props
Session.run(Node.simulation(arena, { input: [Pad], accepts: [Pick] }))
// @ts-expect-error the game does not list the actions its nodes read
Session.run(Node.simulation(arena, { accepts: [Pick] }), { props: { size: 3 } })
// @ts-expect-error nor the message that its nodes are told
Session.run(Node.simulation(arena, { input: [Pad] }), { props: { size: 3 } })
// @ts-expect-error a gun alone has no arena above it
Session.run(Node.simulation(Gun, { input: [Pad], accepts: [Pick] }), { props: { player: "0" as Player.Id } })

/** A member that joins is wired: its signals can be heard, but what only `make` declares belongs in the class of the member. */
class Bell extends Node.Service<Bell>()("Bell", {
  make: Effect.map(Node.signal<number>(), rung => ({ rung }))
}) {}
const chime = Asset.sound("/chime.ogg")
class Tower extends Node.Service<Tower>()("Tower", {
  make: Effect.gen(function*() {
    const count = yield* Node.state(0)
    yield* Node.group("Heard", Bell, bell => Node.connect(bell.rung, n => count.set(n)))
    yield* Node.group("Named", Bell, Effect.fn(function*(bell) { yield* Node.connect(bell.rung, n => count.set(n)) }))
    // @ts-expect-error a cue is declared in `make`
    yield* Node.group("Cued", Bell, bell => Audio.cue(bell.rung, chime))
    // @ts-expect-error and so is a state
    yield* Node.group("Kept", Bell, () => Effect.asVoid(Node.state(0)))
    // @ts-expect-error also when it is one of several things
    yield* Node.group("Both", Bell, Effect.fn(function*(bell) {
      yield* Node.connect(bell.rung, n => count.set(n))
      yield* Node.process(Effect.void)
    }))
    // @ts-expect-error a branch of a player is wired in the same way
    yield* Player.each("Players", Bell, { wire: () => Node.process(Effect.void) })
    // @ts-expect-error and one of a seat
    yield* Seat.each("Seats", Bell, { wire: () => Node.process(Effect.void) })
  })
}) {}
void Tower

const Stray = Node.implement(Node.Contract<{ readonly Stray: true }, void>()("Stray"), {
  make: Node.process(Effect.flatMap(Arena, arena => arena.shake(1)))
})
// @ts-expect-error a stray alone has no arena above it
Session.run(Node.simulation(Stray))

const Eager = Node.implement(Node.Contract<{ readonly Eager: true }, void>()("Eager"), {
  // `make` runs before the nodes above are ready.
  make: () => Effect.flatMap(Arena, arena => arena.shake(1))
})
Node.implement(Arena, {
  make: Effect.fnUntraced(function*() {
    yield* Eager.add("Eager")
    return { shake: () => Effect.void }
  })
}) satisfies { readonly make: (props: {}) => Effect.Effect<unknown, never, Arena | Node.Current | Node.Making> }

const Loud = Node.implement(Node.Contract<{ readonly Loud: true }, void>()("Loud"), {
  make: Effect.fnUntraced(function*() {
    yield* Node.after("1 second", Node.announce(new Boom({ size: 1 })))
    yield* Node.connect(Node.told(Award), ({ points }) => Effect.succeed(points + 1))
  })
})
Session.run(Node.simulation(Loud, { emits: [Boom], accepts: [Award] }))
// @ts-expect-error the game does not list what it announces
Session.run(Node.simulation(Loud, { accepts: [Award] }))
// @ts-expect-error the game does not list what it hears
Session.run(Node.simulation(Loud, { emits: [Boom] }))

const Ball = Node.implement(Node.Contract<{ readonly Ball: true }, void>()("Ball"), {
  make: Effect.fnUntraced(function*() {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 })
    yield* Node.process(body.push({ x: 1 }))
    // @ts-expect-error a plane has no such direction
    yield* Node.process(body.push({ z: 1 }))
  })
})
declare const solver: Layer.Layer<Physics2D.Engine>
export const ran: Effect.Effect<void, Session.InvalidCheckpoint> = Effect.scoped(Effect.asVoid(Session.run(Node.simulation(Ball)))).pipe(
  Effect.provide(solver)
)
// @ts-expect-error the program provides no solver
export const unsolved: Effect.Effect<void, Session.InvalidCheckpoint> = Effect.scoped(Effect.asVoid(Session.run(Node.simulation(Ball))))

const Handlers = Node.implement(Node.Contract<{ readonly Handlers: true }, void>()("Handlers"), {
  // Everything is declared while the node is made. A handler can only act.
  make: () => Node.process(Node.state(0))
})
// @ts-expect-error a handler declares state
Session.run(Node.simulation(Handlers))

// State keeps its type, and an event its data.
const Table = Node.implement(Node.Contract<{ readonly Table: true }, void>()("Table"), {
  make: Effect.fnUntraced(function*() {
    const angle = yield* Node.state(0), tilted = yield* Node.signal<number>()
    // @ts-expect-error an angle is a number
    yield* Node.process(angle.set("3"))
    // @ts-expect-error so is the next one
    yield* Node.process(angle.update(before => String(before)))
    // @ts-expect-error the signal says how far
    yield* Node.process(tilted.emit())
    // @ts-expect-error a schema is one of the value
    yield* Node.state(0, { schema: Schema.String })
    // @ts-expect-error a handler is an Effect that runs at once, and a promise is something to wait for
    yield* Node.process(async () => {})
    yield* Node.connect(tilted, by => angle.set(by))
  })
})
Session.run(Node.simulation(Table))
// @ts-expect-error the message says how big
new Boom()

// A handler may choose what it announces and what it listens to. The game lists all of it.
class Fizz extends Message.make("Fizz") {}
const Bomb = Node.implement(Node.Contract<{ readonly Bomb: true }, void>()("Bomb"), {
  make: Effect.fnUntraced(function*({ wet, by }: { readonly wet: boolean; readonly by: "Fire" | "Kick" }) {
    yield* Node.connect(Player.anyone.pressed(Boots[by]), () => Node.announce(wet ? new Fizz() : new Boom({ size: 2 })))
  })
})
const Boots = Input.actions("Boots", { Fire: Input.button(), Kick: Input.button() })
const BootsKeys = Input.bind(Boots, { Fire: [Input.key("KeyF")], Kick: [Input.key("KeyK")] })
const Bombs = Node.simulation(Bomb, { input: [Boots], emits: [Boom, Fizz] })
const bomb = { props: { wet: true, by: "Kick" } } as const
Session.run(Bombs, bomb)
// @ts-expect-error the game lists only one of the two messages
Session.run(Node.simulation(Bomb, { input: [Boots], emits: [Boom] }), bomb)

// The authority acts on what the game announces, and tells it only what it accepts.
const Louds = Node.simulation(Loud, { emits: [Boom], accepts: [Award] })
Policy.onConfirmed(Louds, Boom, ({ message }) => Effect.succeed([new Award({ points: message.size })]))
// @ts-expect-error the game never announces it
Policy.onConfirmed(Louds, Fizz, () => Effect.succeed([]))
// @ts-expect-error the game does not accept it
Policy.onConfirmed(Louds, Boom, () => Effect.succeed([new Fizz()]))
Effect.map(Story.simulate(Louds), story => {
  story.submit(new Award({ points: 1 }))
  // @ts-expect-error a game says this and is not told it
  story.submit(new Boom({ size: 1 }))
})

// What belongs to one machine is on its page and never in a game, which every machine runs again.
const Loads = Node.implement(Node.Contract<{ readonly Loads: true }, void>()("Loads"), { make: () => Node.fork(Effect.never) })
const Clicks = Node.implement(Node.Contract<{ readonly Clicks: true }, void>()("Clicks"), {
  make: () => Node.process(Seat.of(Seat.first).press(Pad.Fire))
})
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    yield* Loads.add("Loads")
    yield* Clicks.add("Clicks")
    const bombs = yield* Session.add("Bombs", Bombs, bomb)
    const size = yield* Node.state(0)
    yield* Node.connect(bombs.heard(Boom), boom => size.set(boom.size))
    // @ts-expect-error the match announces no such thing
    yield* Node.connect(bombs.heard(Award), () => Effect.void)
    return { bombs, size: size.get }
  })
}) {}
// @ts-expect-error nothing in a game waits
Session.run(Node.simulation(Loads))
// @ts-expect-error a game is given its input
Session.run(Node.simulation(Clicks, { input: [Pad] }))
// @ts-expect-error a page cannot be a session
Session.run(Node.simulation(Page))

const at = document.createElement("div")
type Runs = Effect.Effect<unknown, unknown, Scope.Scope>
export const page = Browser.run(Browser.node(Page, h => h.main()), at).pipe(Effect.provide(Input.layer(PadKeys, BootsKeys))) satisfies Runs
// @ts-expect-error a page that is one gun has no arena
export const lost = Browser.run(Browser.node(Gun, h => h.main()), at, { props: { player: "0" as Player.Id } }) satisfies Runs

// A match may not be there: its room may not have answered, or its checkpoint may be refused.
class Tally extends Node.Service<Tally>()("Tally", {
  make: () => Effect.map(Node.state(0), count => ({ count: count.get, turn: Effect.succeed(Quat.identity) }))
}) {}
export class Watcher extends Node.Service<Watcher>()("Watcher", {
  make: Effect.fnUntraced(function*() {
    const tally = yield* Session.add("Tally", Node.simulation(Tally))
    const seen = yield* Node.state(0)
    yield* Node.process(Effect.flatMap(tally.read(root => root.count), count => seen.set(Option.getOrElse(count, () => 0))))
    // @ts-expect-error there may be nothing to read
    yield* Node.process(Effect.flatMap(tally.read(root => root.count), count => seen.set(count)))
    return { tally }
  })
}) {}

// What follows a node shows it as it is, and what everybody agrees on beside it.
export class TallyView extends Node.Service<TallyView>()("TallyView", {
  make: (tally: Node.Observed<typeof Tally>) => Canvas.paint(Effect.fnUntraced(function*() {
    const shown: number = yield* Node.between(tally.count)
    const turned: Quat.Quat = yield* Node.between(tally.turn, Quat.slerp)
    const agreed: number | undefined = yield* Node.confirmed(tally.count)
    // @ts-expect-error the node may not have been there at that tick
    const sure: number = yield* Node.confirmed(tally.count)
    // @ts-expect-error a rotation is mixed from rotations, and this reads a number
    yield* Node.between(tally.count, Quat.slerp)
    // @ts-expect-error a rotation is no number, so it needs a function that mixes it
    yield* Node.between(tally.turn)
    // @ts-expect-error a tally has no such thing
    yield* Node.between(tally.size)
    return void [shown, turned, agreed, sure], null
  }))
}) {}
// @ts-expect-error HTML is drawn once per tick, so it has nothing to mix
Browser.node(Tally, h => h.p(String(h.lerp(tally => tally.count))))

// What a click runs in its node may need a service, and the page then asks the program for it.
class Depot extends Context.Service<Depot, { readonly load: (name: string) => Effect.Effect<string> }>()("Depot") {}
class News extends Node.Service<News>()("News", {
  make: Effect.fnUntraced(function*() {
    const text = yield* Node.state("")
    const load = (name: string) => Node.fork(Effect.flatMap(Depot, depot => Effect.flatMap(depot.load(name), text.set)))
    return { text: text.get, load, today: load("today"), shake: Effect.flatMap(Arena, arena => arena.shake(1)) }
  })
}) {}
const NewsView = Browser.node(News, (h, news) => h.main(
  h.button.on("click", news.today).children("Today"),
  h.input.on("change", ({ value }) => news.load(value)),
  h.button.on("click", news.shake).children("Shake")
))
export const informed = Browser.run(NewsView, at) satisfies Effect.Effect<unknown, unknown, Scope.Scope | Depot>
// @ts-expect-error the program has to provide the depot
export const uninformed = Browser.run(NewsView, at) satisfies Runs
Browser.node(Tally, h => {
  // @ts-expect-error a tally offers nothing that needs the depot, so the page would not know
  h.button.on("click", Effect.flatMap(Depot, depot => depot.load("today")))
  // @ts-expect-error a click declares no state
  h.button.on("click", Node.state(0))
  return h.main()
})

// A test that mounts a page asks its node what the last tick left.
Effect.map(Browser.attach(NewsView, at), handle => {
  const text: string = handle.read(news => news.text)
  // @ts-expect-error the news has no such thing
  handle.read(news => news.title)
  return text
})

// Only what the authority declares can come from it.
class Whistle extends Message.make("Whistle") {}
class Ruling extends Message.authority("Ruling") {}
Node.simulation(Tally, { accepts: [Ruling] })
// @ts-expect-error a node announces this one, so nobody sends it to the game
Node.simulation(Tally, { accepts: [Whistle] })

// A box asks for what is in it, and for what it is itself.
class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.fnUntraced(function*() {
    const size: number = yield* Node.box("Whole", Node2D.place({ x: 0, y: 0 }), Effect.gen(function*() {
      yield* Gun.add("Gun", { player: "0" as Player.Id })
      return 3
    }))
    return { size }
  })
}) {}
// @ts-expect-error the gun in the box reads actions that the game does not list, and asks for an arena
Session.run(Node.simulation(Crate))
class Drawn extends Node.Service<Drawn>()("Drawn", { make: () => Node.box("Layer", Draw2D.layer, Effect.void) }) {}
// @ts-expect-error a box that is a layer is only there on a page
Session.run(Node.simulation(Drawn))
class Late extends Node.Service<Late>()("Late", {
  make: () => Node.after("1 second", Node.box("Box", Effect.void, Effect.void))
}) {}
// @ts-expect-error a box is made with its node, and not later
Session.run(Node.simulation(Late))
