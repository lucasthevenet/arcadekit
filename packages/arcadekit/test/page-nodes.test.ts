/** What a page does with its own nodes: what may outlive one, who hears a click, and what a test may ask for. */
import { Deferred, Effect, Layer, Option, Random, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

const Pad = Input.actions("Pad", {
  Go: Input.button(), Boost: Input.button(), Dismiss: Input.button()
})
const PadKeys = Input.bind(Pad, { Go: [Input.key("Space")], Boost: [], Dismiss: [] })
class Trim extends Message.player("Pad.Trim", { by: Schema.Int }) {}

describe("a page", () => {
  it("knows in `make` which nodes are ready, and leaves out those that are still being made", () => {
    class Lamp extends Node.Contract<Lamp, { readonly before: number }>()("Lamp") {}
    const lamp = Node.implement(Lamp, { make: Effect.map(Node.all(Lamp), all => ({ before: all.length })) })
    class Street extends Node.Service<Street>()("Street", {
      make: Effect.gen(function*() {
        const first = yield* lamp.add("First"), second = yield* lamp.add("Second")
        return { before: [first.before, second.before], all: (yield* Node.all(Lamp)).length }
      })
    }) {}
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Street, h => h.div()))
      expect(yield* story.read(({ before, all }) => ({ before, all }))).toEqual({ before: [0, 1], all: 2 })
    })))
  })

  it("delivers what a node waited for to that node, and to none that took its place", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const gate = yield* Deferred.make<string>()
      class Card extends Node.Service<Card>()("Card", {
        make: Effect.fnUntraced(function*() {
          const name = yield* Node.state("none")
          return { name: name.get, load: Node.fork(Effect.flatMap(Deferred.await(gate), name.set)) }
        })
      }) {}
      class Table extends Node.Service<Table>()("Table", {
        make: Effect.fnUntraced(function*() {
          const cards = yield* Node.group("Cards", Card)
          yield* cards.spawn()
          return { swap: Effect.andThen(cards.free(), cards.spawn()) }
        })
      }) {}
      const play = Story.run(Browser.node(Table, h => h.div()))

      const kept = yield* play
      const reopened = yield* play
      for (const story of [kept, reopened]) {
        yield* story.tick()
        yield* story.click(Card, card => card.load)
      }
      yield* reopened.click(Table, table => table.swap)
      yield* Deferred.succeed(gate, "Ada")
      yield* Effect.sleep("5 millis")
      yield* kept.tick()
      yield* reopened.tick(2)
      expect(yield* kept.look(Card, card => card.name)).toBe("Ada")
      expect(yield* reopened.look(Card, card => card.name)).toBe("none")
    }))))

  it("refuses a click in a node that is not there, so a test cannot pass for nothing", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Door extends Node.Service<Door>()("Door", { make: () => Effect.succeed({ toggle: Effect.void }) }) {}
      class Hall extends Node.Service<Hall>()("Hall", { make: () => Effect.succeed({}) }) {}
      const story = yield* Story.run(Browser.node(Hall, h => h.div.children("empty")))
      expect(String(yield* Effect.exit(story.click(Door, door => door.toggle)))).toContain("There is no Door to click in")
      expect(String(yield* Effect.exit(story.click(Door, Pad.Go)))).toContain("There is no Door to click in")
    }))))

  it("holds back a click while a node captures what it raises, as it does a key", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Boat extends Node.Service<Boat>()("Boat", {
        make: Effect.fnUntraced(function*() {
          const boosts = yield* Node.state(0), trim = yield* Node.state(0)
          yield* Node.connect(Player.anyone.pressed(Pad.Boost), () => boosts.update(n => n + 1))
          yield* Node.connect(Player.anyone.told(Trim), ({ data }) => trim.update(n => n + data.by))
          return { boosts: boosts.get, trim: trim.get }
        })
      }) {}
      class Notice extends Node.Service<Notice>()("Notice", {
        make: Effect.fnUntraced(function*() {
          yield* Seat.anyone.capture([Pad.Boost, Trim])
          yield* Node.connect(Seat.anyone.pressed(Pad.Dismiss), () => Node.free)
        })
      }) {}
      class Desk extends Node.Service<Desk>()("Desk", {
        make: Effect.fnUntraced(function*() {
          yield* Session.add("Boat", Node.simulation(Boat, { input: [Pad], accepts: [Trim] }))
          const notices = yield* Node.group("Notices", Notice)
          yield* notices.spawn()
        })
      }) {}
      const story = yield* Story.run(Browser.node(Desk, h => h.div.children("harbor"))).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.tick()
      const sail = Effect.gen(function*() {
        yield* story.click(Boat, Pad.Boost)
        yield* story.click(Boat, new Trim({ by: 2 }))
        yield* story.tick()
        return yield* story.look(Boat, boat => Effect.all([boat.boosts, boat.trim]))
      })
      expect(yield* sail).toEqual([0, 0])
      yield* story.click(Desk, Pad.Dismiss)
      yield* story.tick()
      expect(yield* sail).toEqual([1, 2])
    }))))

  it("raises one press for a button that is held, as a key does", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Counter extends Node.Service<Counter>()("Counter", {
        make: Effect.fnUntraced(function*() {
          const presses = yield* Node.state(0), held = yield* Node.state(0)
          yield* Node.connect(Seat.of(Seat.first).pressed(Pad.Go), () => presses.update(n => n + 1))
          yield* Node.process(Effect.gen(function*() {
            const { Go } = yield* Seat.of(Seat.first).read(Pad)
            if (Go) yield* held.update(n => n + 1)
          }))
          return { count: Effect.all({ presses: presses.get, held: held.get }) }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Counter, h => h.div.children("counter"))).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(5)
      expect(yield* story.read(counter => counter.count)).toEqual({ presses: 1, held: 5 })
      // Holding what is already held is no second press.
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(2)
      expect(yield* story.read(counter => counter.count)).toEqual({ presses: 1, held: 7 })
      yield* story.hold(0, Pad.Go, false)
      yield* story.tick()
      // Said twice before the tick that hears it, a press is still one press.
      yield* story.hold(0, Pad.Go, true)
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(3)
      expect(yield* story.read(counter => counter.count)).toEqual({ presses: 2, held: 10 })
    }))))

  it("has no game of an online session until its room answers", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Sim extends Node.Service<Sim>()("Sim", { make: () => Effect.succeed({ n: 0 }) }) {}
      class Top extends Node.Service<Top>()("Top", {
        make: () => Effect.map(Session.add("Sim", Node.simulation(Sim), { at: Session.room("harbor") }), match => ({ match }))
      }) {}
      const SimView = Browser.node(Sim, h => h.p.children("sim"))
      // A room that never answers. The page keeps running and says so, instead of refusing to start.
      const waiting = Layer.succeed(Session.Transport)(Session.Transport.of({ connect: () => Effect.never }))
      const story = yield* Effect.provide(
        Story.run(Browser.node(Top, (h, { match }) => h.div(h.session(match, SimView)))), waiting
      )
      yield* story.tick(3)
      expect((yield* story.read(top => top.match.link)).status).toBe("connecting")
      expect(yield* story.read(top => top.match.read(sim => sim.n))).toEqual(Option.none())
      expect(yield* story.look(Sim, sim => sim.n)).toBeUndefined()
    }))))

  it("has a node ready for whoever reads it as soon as it is there", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Score extends Node.Service<Score>()("Score", {
        make: Effect.fnUntraced(function*() {
          const points = yield* Node.state(yield* Random.nextIntBetween(1, 1000))
          return { points: points.get }
        })
      }) {}
      const seen: number[] = []
      class Row extends Node.Service<Row>()("Row", {
        make: ({ points }: { readonly points: Effect.Effect<number> }) =>
          Node.process(Effect.flatMap(points, now => Effect.sync(() => void seen.push(now))))
      }) {}
      class Sheet extends Node.Service<Sheet>()("Sheet", {
        make: Effect.fnUntraced(function*() {
          const { points } = yield* Score.add("Score")
          seen.push(yield* points)
          yield* Row.add("Row", { points })
          return { points }
        })
      }) {}
      class Hall extends Node.Service<Hall>()("Hall", {
        make: Effect.fnUntraced(function*() {
          const sheets = yield* Node.group("Sheets", Sheet)
          return { open: Effect.asVoid(sheets.spawn()) }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Hall, h => h.div()))
      yield* story.click(Hall, hall => hall.open)
      // The click made the whole branch at once, so whoever looks now finds all of it.
      const points = yield* story.look(Sheet, sheet => sheet.points)
      expect(points).toBeGreaterThan(0)
      yield* story.tick(3)
      expect(seen).toEqual([points, points, points, points])
    }))))

  it("hears a signal it looked for on behalf of a member that joined while it played", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Door extends Node.Service<Door>()("Door", { make: () => Effect.succeed({}) }) {}
      class Hall extends Node.Service<Hall>()("Hall", {
        make: Effect.fnUntraced(function*() {
          const heard = yield* Node.state(0)
          const doors = yield* Node.group("Doors", Door, () =>
            Node.connect(Seat.anyone.pressed(Pad.Go), () => heard.update(n => n + 1)))
          yield* Node.connect(Seat.anyone.pressed(Pad.Boost), () => doors.spawn())
          yield* Node.connect(Seat.anyone.pressed(Pad.Dismiss), () => doors.free())
          return { heard: heard.get }
        })
      }) {}
      const story = yield* Story.run(Browser.node(Hall, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)))
      const heard = story.read(hall => hall.heard)
      yield* story.press(0, Pad.Go)
      expect(yield* heard).toBe(0)
      yield* story.press(0, Pad.Boost)
      yield* story.press(0, Pad.Go)
      expect(yield* heard).toBe(1)
      // The handler ends with the member it was for.
      yield* story.press(0, Pad.Dismiss)
      yield* story.press(0, Pad.Go)
      expect(yield* heard).toBe(1)
    }))))

  it("shows a node deep inside a session at the tick of that session, and sends its clicks there", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const player = Player.Id.make("0")
      const counted = Effect.gen(function*() {
        const n = yield* Node.state(0), held = yield* Node.state(false), trim = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          yield* n.update(n => n + 1)
          yield* held.set((yield* Player.of(player).read(Pad)).Go)
        }))
        yield* Node.connect(Player.of(player).told(Trim), ({ by }) => trim.update(n => n + by))
        return { n: n.get, held: held.get, trim: trim.get }
      })
      class Leaf extends Node.Service<Leaf>()("Leaf", { make: () => counted }) {}
      class Mid extends Node.Service<Mid>()("Mid", { make: () => Effect.tap(counted, Leaf.add("Leaf")) }) {}
      class Root extends Node.Service<Root>()("Root", { make: () => Effect.tap(counted, Mid.add("Mid")) }) {}
      const Game = Node.simulation(Root, { input: [Pad], accepts: [Trim] })
      class Table extends Node.Service<Table>()("Table", {
        make: () => Effect.map(Session.add("Game", Game), match => ({ match }))
      }) {}
      // The session opens five ticks after the page, so the two clocks can be told apart.
      class Page extends Node.Service<Page>()("Page", {
        make: Effect.fnUntraced(function*() {
          const tables = yield* Node.group("Tables", Table)
          yield* Node.after(`${5 / 60} seconds`, tables.spawn())
        })
      }) {}
      const story = yield* Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(12)
      expect(story.now).toBe(12)
      expect(yield* story.look(Table, ({ match }) => match.tick)).toBe(7)
      for (const type of [Root, Mid, Leaf]) {
        expect(yield* story.look(type, node => Effect.all([node.n, node.held]))).toEqual([7, true])
      }
      yield* story.click(Leaf, new Trim({ by: 2 }))
      yield* story.tick()
      expect(yield* story.look(Leaf, leaf => leaf.trim)).toBe(2)
    }))))
})
