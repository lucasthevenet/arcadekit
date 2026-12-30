/** What a game says of who may know something, while one machine still runs all of it. */
import { Context, Effect, Option, Random, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Message, Mode, Node, Node2D, Player, Session } from "arcadekit"
import { Body, Body2D, Groups, Shape } from "arcadekit/physics/2d"
import { Room } from "arcadekit/server"
import { Sight2D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { does, everywhere, quiet, they } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Draw: Input.button(), Show: Input.button() })
class Peeked extends Message.make("Peeked", { card: Schema.Int }) {}

class Table extends Node.Contract<Table, { readonly take: Effect.Effect<number | undefined, Known.Unknown> }>()("Table") {}
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const { slot } = yield* Player.Me, open = yield* Node.state(false)
    const cards = yield* Node.state([] as readonly number[], {
      known: Effect.flatMap(open.get, open => open ? Known.everybody : Known.owner)
    })
    const count = yield* Known.reveal(Effect.map(cards.get, cards => cards.length))
    yield* Node.connect(Input.pressed(Pad.Draw), () => Known.wait(Effect.gen(function*() {
      const card = yield* (yield* Table).take
      if (card === undefined) return
      yield* cards.update(cards => [...cards, card])
      yield* Node.announce(new Peeked({ card }), { known: Known.owner })
    })))
    yield* Node.connect(Input.pressed(Pad.Show), () => open.set(true))
    return { slot, cards: cards.get, count }
  })
}) {}
const CardTable = Node.implement(Table, {
  make: Effect.gen(function*() {
    const deck = yield* Node.state<readonly number[]>(yield* Random.shuffle([1, 2, 3, 4, 5]), { known: Known.nobody })
    const left = yield* Known.reveal(Effect.map(deck.get, deck => deck.length))
    const over = yield* Node.state(false), fuse = yield* Node.timer("100 millis", over.set(true), { known: Known.nobody })
    yield* Node.connect(Player.joined, () => fuse.start())
    const hands = yield* Player.each("Hands", Hand)
    return {
      take: Effect.gen(function*() {
        const [top, ...rest] = yield* deck.get
        yield* deck.set(rest)
        return top
      }),
      deck: deck.get, left, over: over.get, hands: hands.all, fuse: fuse.left
    }
  })
})
const Cards = Node.simulation(CardTable, { input: [Pad], emits: [Peeked], secrets: true })

describe("a game that hides something", () => {
  it.effect("runs whole on one machine, which knows all of it", () => Effect.gen(function*() {
    const session = yield* Session.run(Cards, { people: 2, seed: 5 })
    const deck = session.read(table => table.deck)
    expect(session.read(table => table.left)).toBe(5)
    yield* session.tick()
    yield* session.tick(they({ 0: [Pad.Draw] }).frames)
    yield* session.tick(they({ 0: [Pad.Draw], 1: [Pad.Draw] }).frames)
    const hands = session.read(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => hand.cards)))
    expect(hands).toEqual([[deck[0], deck[1]], [deck[2]]])
    expect(session.read(table => Effect.flatMap(table.hands, hands => Effect.forEach(hands, hand => hand.count)))).toEqual([2, 1])
    expect(session.read(table => Effect.all([table.left, table.over]))).toEqual([2, false])
    expect(session.read(table => table.fuse)).toBeCloseTo(4 / 60)
    for (let i = 0; i < 5; i++) yield* session.tick()
    expect(session.read(table => Effect.all([table.fuse, table.over]))).toEqual([0, true])
    expect(session.heard.map(({ message }) => message)).toEqual(hands.flat().map(card => new Peeked({ card })))
  }))

  it("goes on the same from every save and after every rollback", () => {
    everywhere(Cards, [does(Pad.Draw), ...quiet(2), does(Pad.Draw), does(Pad.Show), ...quiet(5), does(Pad.Draw)])
  })

  it.effect("knows every node that is there, since it runs all of the game", () => Effect.gen(function*() {
    class Spy extends Node.Service<Spy>()("Spy", {
      make: Effect.andThen(Known.only(Known.owner), Effect.map(Player.Me, ({ slot }) => ({ slot })))
    }) {}
    class Mole extends Node.Service<Mole>()("Mole", {
      make: ({ hole }: { readonly hole: number }) => Effect.as(Known.only(Known.nobody), { hole })
    }) {}
    class Den extends Node.Service<Den>()("Den", {
      make: Effect.gen(function*() {
        const spies = yield* Player.each("Spies", Spy), more = yield* Player.group("More", Spy), moles = yield* Node.group("Moles", Mole)
        yield* Node.connect(Player.joined, ({ id, slot }) => Effect.andThen(more.spawn(id), moles.spawn({ hole: slot })))
        return { spies: spies.known, more: more.known, moles: moles.known, all: Node.known(Spy), every: Effect.all([spies.all, more.all, moles.all]) }
      })
    }) {}
    const session = yield* Session.run(Node.simulation(Den, { secrets: true }), { people: 2 })
    yield* session.tick()
    const slots = [{ slot: 0 }, { slot: 1 }], holes = [{ hole: 0 }, { hole: 1 }]
    expect(session.read(den => Effect.all([den.spies, den.more, den.moles]))).toEqual([slots, slots, holes])
    expect(session.read(den => den.every)).toEqual([slots, slots, holes])
    expect(session.read(den => den.all)).toHaveLength(4)
  }))

  it.effect("is not opened by a room, which would send all of it to everybody", () => Effect.gen(function*() {
    const why = yield* Effect.exit(Room.open(Cards, { name: "cards" }))
    expect(String(why)).toContain("Table has secrets, and this room would send all of the match to everybody")
  }))

  it.effect("gives what the server alone does the services of the program", () => Effect.gen(function*() {
    class Loot extends Context.Service<Loot, { readonly roll: (luck: number) => string }>()("Loot") {}
    class Chest extends Node.Service<Chest>()("Chest", {
      make: Effect.gen(function*() {
        const item = yield* Node.state("", { known: Known.nobody })
        yield* Node.after("1 millis", Known.server(Effect.gen(function*() {
          yield* item.set((yield* Loot).roll(yield* Random.next) + (yield* item.get))
        })))
        return { item: item.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Chest, { secrets: true })).pipe(
      Effect.provideService(Loot, { roll: luck => luck >= 0 && luck < 1 ? "coin" : "nothing" }))
    story.tick()
    expect(story.read(chest => chest.item)).toBe("coin")
  }))
})

describe("a game that hides something in the wrong place", () => {
  class Seen extends Node.Service<Seen>()("Seen", { make: Known.only(Known.nobody) }) {}
  class Twice extends Node.Service<Twice>()("Twice", {
    make: Effect.andThen(Known.only(Known.owner), Known.only(Known.nobody))
  }) {}
  class Boxed extends Node.Service<Boxed>()("Boxed", {
    make: Node.box("Box", Effect.andThen(Node2D.place({ x: 0, y: 0 }), Known.only(Known.nobody)), Effect.void)
  }) {}
  class Moody extends Node.Service<Moody>()("Moody", {
    make: Effect.asVoid(Mode.make<{ Calm: void }>()("Mood", "Calm", () => ({ Calm: Known.only(Known.nobody) })))
  }) {}
  /** Opens a game that the types refuse, as a program without types would. */
  const open = (make: Effect.Effect<unknown, never, any>, secrets = true) => {
    class Root extends Node.Service<Root>()("Root", { make: Effect.asVoid(make) }) {}
    return () => Effect.runSync(Effect.scoped(Story.simulate(Node.simulation(Root, { secrets }) as never)))
  }
  const group = (type: Node.Class<any, any, {}, any>) => Effect.flatMap(Node.group("All", type), all => all.spawn())

  it("says so when the game does not say that it has secrets", () => {
    const missing = /keeps something from a player\. Say `secrets: true` in the Node\.simulation of its game/
    expect(open(Node.state(0, { known: Known.nobody }), false)).toThrow(missing)
    expect(open(Node.timer("1 second", Effect.void, { known: Known.nobody }), false)).toThrow(missing)
    expect(open(group(Seen), false)).toThrow(missing)
    for (const rule of [Known.server(Effect.void), Node.announce({ _tag: "Any" }, { known: Known.nobody })]) {
      const story = open(Node.process(rule), false)()
      expect(() => story.tick()).toThrow(missing)
    }
    expect(open(group(Seen))).not.toThrow()
  })

  it("says so when what it hides is always there", () => {
    const always = /is always there, so Known\.only cannot hide it/
    expect(open(Known.only(Known.nobody))).toThrow(always)
    expect(open(Seen.add("Seen"))).toThrow(always)
    expect(open(group(Boxed))).toThrow(always)
    expect(open(group(Moody))).toThrow(always)
    expect(open(group(Twice))).toThrow(/says Known\.only twice/)
  })
})

describe("what a node reveals", () => {
  class Counter extends Node.Service<Counter>()("Counter", {
    make: Effect.gen(function*() {
      const n = yield* Node.state(1, { known: Known.nobody }), heard = yield* Node.state<readonly number[]>([])
      const double = yield* Known.reveal(Effect.map(n.get, n => n * 2))
      // It is worked out from what is above it in the same tick, because that comes first.
      yield* Node.process(Known.wait(Effect.gen(function*() {
        yield* n.update(n => n + 1)
        yield* heard.set([...yield* heard.get, yield* double])
      })))
      return { n: n.get, double, heard: heard.get }
    })
  }) {}

  it.effect("is there with the node, and says within a tick what the last one left", () => Effect.gen(function*() {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const all = yield* Node.group("All", Counter), first = yield* Node.state<readonly number[]>([])
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick !== 2 ? Effect.void
          : Effect.flatMap(all.spawn(), one => Effect.flatMap(one.double, double => first.set([double])))))
        return { first: first.get, all: all.all }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Root, { secrets: true }))
    story.tick(2)
    expect(story.read(root => root.first)).toEqual([2])
    story.tick(3)
    expect(story.read(root => Effect.flatMap(root.all, ([one]) => Effect.all([one!.n, one!.double, one!.heard])))).toEqual([4, 8, [2, 4, 6]])
  }))

  it.effect("is worked out for a node before those below it", () => Effect.gen(function*() {
    class Root extends Node.Contract<Root, { readonly shown: Effect.Effect<number> }>()("Root") {}
    class Below extends Node.Service<Below>()("Below", {
      make: Effect.map(Known.reveal(Effect.flatMap(Root, root => root.shown)), shown => ({ shown }))
    }) {}
    const Top = Node.implement(Root, {
      make: Effect.gen(function*() {
        const n = yield* Node.state(0), below = yield* Below.add("Below")
        yield* Node.process(n.update(n => n + 1))
        return { shown: yield* Known.reveal(n.get), below: below.shown }
      })
    })
    const story = yield* Story.simulate(Node.simulation(Top))
    for (const n of [1, 2]) {
      story.tick()
      expect(story.read(root => Effect.all([root.shown, root.below]))).toEqual([n, n])
    }
  }))

  it("is saved, also when JSON cannot hold it, and is the same after every rollback", () => {
    class Purse extends Node.Service<Purse>()("Purse", {
      make: Effect.gen(function*() {
        const cards = yield* Node.state<readonly number[]>([], { known: Known.nobody })
        const top = yield* Known.reveal(Effect.map(cards.get, cards => Option.fromUndefinedOr(cards.at(-1))), { schema: Schema.Option(Schema.Finite) })
        yield* Node.process(Known.wait(Effect.flatMap(Random.next, card => cards.update(all => [...all, card]))))
        const seen = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(top, top => seen.set(Option.getOrElse(top, () => -1))))
      })
    }) {}
    class Purses extends Node.Service<Purses>()("Purses", {
      make: Effect.gen(function*() {
        const purses = yield* Node.group("All", Purse)
        yield* Node.process(purses.spawn())
      })
    }) {}
    everywhere(Node.simulation(Purses, { secrets: true }), quiet(5))
  })

  it.effect("only reads the game", () => Effect.gen(function*() {
    const opens = (value: (n: Node.State<number>) => Effect.Effect<unknown>) => {
      class Root extends Node.Service<Root>()("Root", {
        make: Effect.gen(function*() { yield* Known.reveal(value(yield* Node.state(0))) })
      }) {}
      return () => Effect.runSync(Effect.scoped(Story.simulate(Node.simulation(Root))))
    }
    expect(opens(n => n.get)).not.toThrow()
    expect(opens(n => n.set(1))).toThrow(/Only the game's own handlers can change it/)
    expect(opens(() => Random.next)).toThrow(/would change the match/)
  }))
})

describe("who may know something", () => {
  /** Whom each of these names, asked in the branch of each of three players. */
  const asked = Effect.fnUntraced(function*(who: Known.Who<any>, people = 3, players?: 1) {
    class Asker extends Node.Service<Asker>()("Asker", {
      make: Effect.gen(function*() {
        const named = yield* Node.state<string | readonly string[]>([])
        yield* Node.process(Effect.flatMap(who, players => named.set(typeof players === "string" ? players : [...players])))
        return { named: named.get }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        if (players) return { named: Effect.map((yield* Asker.add("Asker")).named, named => [named]) }
        const askers = yield* Player.each("Askers", Asker)
        return { named: Effect.flatMap(askers.all, all => Effect.forEach(all, one => one.named)) }
      })
    }) {}
    const session = yield* Session.run(Node.simulation(Root, players ? { players } : {}) as never, { people })
    yield* session.tick()
    yield* session.tick()
    return session.read((root: any) => root.named as Effect.Effect<readonly unknown[]>)
  })

  it.effect("is everybody, nobody, the owner, those that pass, or all that one of several names", () => Effect.gen(function*() {
    const even = Known.those(({ slot }) => slot % 2 === 0)
    expect(yield* asked(Known.everybody)).toEqual(["everybody", "everybody", "everybody"])
    expect(yield* asked(Known.nobody)).toEqual([[], [], []])
    expect(yield* asked(Known.owner)).toEqual([["0"], ["1"], ["2"]])
    expect(yield* asked(even)).toEqual([["0", "2"], ["0", "2"], ["0", "2"]])
    expect(yield* asked(Known.any(Known.owner, even, Known.nobody))).toEqual([["0", "2"], ["1", "0", "2"], ["2", "0"]])
    expect(yield* asked(Known.any(Known.owner, Known.everybody))).toEqual(["everybody", "everybody", "everybody"])
    expect(yield* asked(Known.any())).toEqual([[], [], []])
    // All of a game for one player is theirs.
    expect(yield* asked(Known.owner, 1, 1)).toEqual(["everybody"])
  }))
})

describe("who sees something", () => {
  const Walls = 1, Movers = 2
  /** Three players stand at 0, 10 and 20, and a stone at `x` says who is near and who sees it. */
  const field = (options: { readonly team?: boolean; readonly x?: number; readonly wall?: number } = {}) => {
    const { team = false, x = 8, wall } = options
    class Hero extends Node.Service<Hero>()("Hero", {
      make: Effect.gen(function*() {
        const { slot } = yield* Player.Me
        yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5), groups: Groups.make(Movers) }), { x: slot * 10, y: 0 })
        yield* Eye.add("Eye", { slot })
        yield* Node.connect(Input.pressed(Pad.Show), () => Node.free)
      })
    }) {}
    // What a hero carries sees from where the hero is.
    class Eye extends Node.Service<Eye>()("Eye", {
      make: ({ slot }: { readonly slot: number }) =>
        Sight2D.eye({ range: 8, ...(team && { for: Known.those(player => player.slot % 2 === slot % 2) }) })
    }) {}
    class Stone extends Node.Service<Stone>()("Stone", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x, y: 0 })
        const near = yield* Node.state<readonly string[]>([]), seen = yield* Node.state<readonly string[]>([])
        const names = (players: Known.Players) => typeof players === "string" ? [players] : [...players].sort()
        yield* Node.process(Effect.gen(function*() {
          yield* near.set(names(yield* Sight2D.near))
          yield* seen.set(names(yield* Sight2D.seen({ past: Groups.make(Movers, Walls) })))
        }))
        return { near: near.get, seen: seen.get }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
        if (wall !== undefined) yield* Wall.add("Wall", { x: wall })
        yield* Player.each("Heroes", Hero)
        return yield* Stone.add("Stone")
      })
    }) {}
    class Wall extends Node.Service<Wall>()("Wall", {
      make: ({ x }: { readonly x: number }) => Body2D.make(Body.fixed({ shape: Shape.box(1, 4), groups: Groups.make(Walls) }), { x, y: 0 })
    }) {}
    return Node.simulation(Field, { input: [Pad] })
  }
  const after = Effect.fnUntraced(function*(game: ReturnType<typeof field>, frames: Readonly<Record<string, Input.Frame>> = {}) {
    const session = yield* Session.run(game, { people: 3 })
    for (let i = 0; i < 2; i++) yield* session.tick()
    yield* session.tick(frames)
    return session.read(stone => Effect.all({ near: stone.near, seen: stone.seen }))
  }, Effect.provide(Jolt2D.layer))

  it.effect("is a player whose eye reaches it, up to the very end of its range", () => Effect.gen(function*() {
    expect((yield* after(field())).near).toEqual(["0", "1"])
    expect((yield* after(field({ x: 8.01 }))).near).toEqual(["1"])
    expect((yield* after(field({ x: 40 }))).near).toEqual([])
  }))

  it.effect("is everybody whom an eye is for", () => Effect.gen(function*() {
    expect((yield* after(field({ team: true, x: 3 }))).near).toEqual(["0", "1", "2"])
    expect((yield* after(field({ team: true, x: -1 }))).near).toEqual(["0", "2"])
  }))

  it.effect("is nobody whose eye is gone", () => Effect.gen(function*() {
    expect((yield* after(field(), they({ 0: [Pad.Show] }).frames)).near).toEqual(["1"])
  }))

  it.effect("is not a player with a wall in between, and other movers hide nothing", () => Effect.gen(function*() {
    expect(yield* after(field({ wall: 4 }))).toEqual({ near: ["0", "1"], seen: ["1"] })
    // From where hero 1 stands, that hero is no wall.
    expect(yield* after(field({ x: 10, team: true }))).toEqual({ near: ["1"], seen: ["1"] })
    expect(yield* after(field({ x: 5, wall: 9 }))).toEqual({ near: ["0", "1"], seen: ["0"] })
  }))

  it("refuses an eye that is no eye, and a second one", () => {
    const open = (make: Effect.Effect<void, never, any>) => () => {
      class Root extends Node.Service<Root>()("Root", { make }) {}
      return Effect.runSync(Effect.scoped(Story.simulate(Node.simulation(Root) as never)))
    }
    const eye = (range: number) => Sight2D.eye({ range, for: Known.nobody })
    for (const range of [-1, NaN, Infinity]) expect(open(eye(range))).toThrow(/nonnegative finite distance/)
    expect(open(Effect.andThen(eye(1), eye(2)))).toThrow(/has an eye already/)
    expect(open(eye(0))).not.toThrow()
  })
})
