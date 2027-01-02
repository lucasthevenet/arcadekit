/** A match gets the services around `Session.add` and `Replica.watch`, at home and in a room, and nothing else of the page. */
import { Clock, Context, Effect, Layer, Option, Random, Schema, type Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Body, Body2D, Physics2D, Shape } from "arcadekit/physics/2d"
import { Replica } from "arcadekit/replication"
import { Room } from "arcadekit/server"
import { Story } from "arcadekit/testing"
import { Transport } from "arcadekit/transport"
import { Jolt2D } from "@arcadekit/jolt/2d"

class Name extends Context.Service<Name, string>()("Name") {}

class Cave extends Node.Service<Cave>()("Cave", {
  make: Effect.gen(function*() {
    const name = yield* Name, heard = yield* Node.state<string | null>(null), strange = yield* Node.state<readonly boolean[]>([])
    yield* Node.process(Effect.gen(function*() {
      yield* heard.set(yield* Name)
      yield* strange.set(yield* ofPage())
    }))
    return { all: Effect.all({ name: Effect.succeed(name), heard: heard.get, strange: strange.get }) }
  })
}) {}
/** Whether the page, its seat and the player there are in reach, though the types let no game ask for them. */
const ofPage = (): Effect.Effect<readonly boolean[]> => Effect.contextWith((around: Context.Context<never>) =>
  Effect.succeed([Page.key, Seat.Me.key, Player.Me.key].map(key => around.mapUnsafe.has(key))))
const Game = Node.simulation(Cave, { players: 2 })
class Echo extends Node.Contract<Echo>()("Echo", { name: Schema.String, heard: Schema.NullOr(Schema.String) }) {}
const Told = Replica.define({ name: "Told", version: 1, nodes: [Echo] })
const told = Told.project(Game, [Replica.implement(Echo, Cave, ({ all }) => Effect.map(all, ({ name, heard }) => ({ name, heard })))])

class Lobby extends Node.Service<Lobby>()("Lobby", { make: Effect.succeed({}) }) {}
interface Where {
  readonly at: Session.Place
  readonly game: typeof Game
}
/** It is in the branch of a seat and of the player there, which are those of another match. */
class Booth extends Node.Service<Booth>()("Booth", {
  make: Effect.fnUntraced(function*({ at, game }: Where) {
    const match = yield* Effect.provideService(Session.add("Match", game, { at }), Name, "cave")
    return { seen: match.predicted(cave => cave.all) }
  })
}) {}
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*(where: Where) {
    const lobby = yield* Session.add("Lobby", Node.simulation(Lobby))
    const booths = yield* Seat.each("Booths", Booth, { in: lobby, props: () => where })
    return { seen: Effect.flatMap(booths.all, ([booth]) => booth!.seen) }
  })
}) {}
const view = Browser.node(Page, h => h.main())

/** Every room has a server of its own, which calls the cave something else. */
const Rooms = Layer.effect(Session.Transport, Effect.map(Effect.scope, scope => Session.Transport.of({
  connect: name => Effect.gen(function*() {
    const [here, there] = yield* Transport.pair({ capacity: 512 })
    const room = yield* Effect.orDie(Effect.provideService(Room.open(Game, { name }), Name, "hall"))
    yield* Effect.forkIn(Effect.flatMap(Room.greet(there), caller => room.admit(caller, { players: 2 })), scope)
    yield* Effect.forkIn(Effect.forever(Effect.andThen(room.advance, Effect.sleep("5 millis"))), scope)
    return here
  })
})))
const settle = Effect.fnUntraced(function*(tick: Effect.Effect<void, unknown, Scope.Scope>) {
  for (let i = 0; i < 20; i++) {
    yield* Effect.orDie(tick)
    yield* Effect.sleep("5 millis")
  }
})

describe.each([
  ["at home", Session.here()], ["in a room", Session.room("cave")]
] as const)("a match %s", (_, at) => {
  it.live("gets a service that is around it, and nothing that belongs to the page", () => Effect.gen(function*() {
    const story = yield* Story.run(view, { props: { at, game: Game } })
    yield* settle(story.tick())
    expect(yield* story.read(page => page.seen)).toEqual(Option.some({ name: "cave", heard: "cave", strange: [false, false, false] }))
  }).pipe(Effect.scoped, Effect.provide(Rooms)))

  it.live("gets the nearest one, and not that of the program", () => Effect.gen(function*() {
    const story = yield* Story.run(view, { props: { at, game: Game } })
    yield* settle(story.tick())
    expect(yield* story.read(page => page.seen)).toMatchObject(Option.some({ name: "cave", heard: "cave" }))
  }).pipe(Effect.scoped, Effect.provide(Rooms), Effect.provideService(Name, "program")))
})

it.effect("a match that is seen through a view gets them as well", () => Effect.gen(function*() {
  class Stand extends Node.Service<Stand>()("Stand", {
    make: Effect.gen(function*() {
      const match = yield* Effect.provideService(Replica.watch("Match", told), Name, "cave")
      return { echoes: match.all(Echo) }
    })
  }) {}
  const story = yield* Story.run(Browser.node(Stand, h => h.main()))
  yield* story.tick(2)
  expect(yield* story.read(stand => stand.echoes)).toEqual([{ name: "cave", heard: "cave" }])
}).pipe(Effect.scoped))

it.effect("a match keeps its own time and chance", () => Effect.gen(function*() {
  class Dice extends Node.Service<Dice>()("Dice", {
    make: Effect.gen(function*() {
      const rolls = yield* Node.state<readonly number[]>([])
      yield* Node.process(Effect.gen(function*() {
        const now = yield* Clock.currentTimeMillis, roll = yield* Random.next
        yield* rolls.update(all => [...all, now, roll])
      }))
      return { rolls: rolls.get }
    })
  }) {}
  const at = Session.here({ seed: 7 }), Rolling = Node.simulation(Dice)
  class Mat extends Node.Service<Mat>()("Mat", {
    make: Effect.gen(function*() {
      const plain = yield* Session.add("Plain", Rolling, { at })
      const other = yield* Session.add("Other", Rolling, { at }).pipe(Random.withSeed("other"), Effect.updateService(Clock.Clock, clock => ({
        ...clock, currentTimeMillisUnsafe: () => 1, currentTimeMillis: Effect.succeed(1)
      })))
      return { both: Effect.all([plain, other].map(match => match.predicted(dice => dice.rolls))) }
    })
  }) {}
  const story = yield* Story.run(Browser.node(Mat, h => h.main()))
  yield* story.tick(3)
  const [plain, other] = yield* story.read(mat => mat.both)
  expect(Option.getOrThrow(plain!)).toHaveLength(6)
  expect(other).toEqual(plain)
}).pipe(Effect.scoped))

it.effect("one match has a solver that the program does not have", () => Effect.gen(function*() {
  class Ball extends Node.Service<Ball>()("Ball", {
    make: Effect.map(Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: 0 }), ({ pose }) => ({ pose: pose.get }))
  }) {}
  const Falling = Node.simulation(Ball)
  class Yard extends Node.Service<Yard>()("Yard", {
    make: Effect.fnUntraced(function*({ engine }: { readonly engine: Physics2D.Engine["Service"] }) {
      const match = yield* Effect.provideService(Session.add("Match", Falling), Physics2D.Engine, engine)
      return { pose: match.predicted(ball => ball.pose) }
    })
  }) {}
  const engine = Context.get(yield* Layer.build(Jolt2D.layer), Physics2D.Engine)
  const story = yield* Story.run(Browser.node(Yard, h => h.main()), { props: { engine } })
  yield* story.tick(5)
  expect(Option.getOrThrow(yield* story.read(yard => yard.pose)).y).not.toBe(0)
}).pipe(Effect.scoped))
