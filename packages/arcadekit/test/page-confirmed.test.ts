/**
 * A session that predicts has two states: what the player sees and what nothing takes back. Which of the two a drawing, a
 * node of the page and a save read, and what the page does while the two differ.
 */
import { Context, Effect, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"
import { above } from "../src/input/rebinding.js"
import type { Kind } from "../src/internal/node/tree.js"
import { page } from "../src/internal/page/page.js"
import { changes, inRoom, pressing, type Room } from "./page-room.ts"
import { many } from "./hosting.ts"

class Taken extends Message.make("Taken", { by: Schema.String }) {}

const Pad = Input.actions("Arena", { Grab: Input.button() })
const PadKeys = Input.bind(Pad, { Grab: [Input.key("KeyE")] })

/** One coin, which belongs to the first member who grabs it. Its owner then stands on a podium. */
class Coin extends Node.Service<Coin>()("Coin", { make: () => Effect.succeed({ worth: 5 }) }) {}
class Podium extends Node.Service<Podium>()("Podium", {
  make: ({ player }: { readonly player: string }) => Effect.succeed({ player })
}) {}
class Arena extends Node.Service<Arena>()("Arena", {
  make: Effect.fnUntraced(function*() {
    const owner = yield* Node.state<string | null>(null)
    const floor = yield* Node.group("Floor", Coin), podium = yield* Node.group("Podium", Podium)
    yield* floor.spawn()
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by: player }) {
      if ((yield* owner.get) !== null) return
      yield* owner.set(player)
      yield* floor.free()
      yield* podium.spawn({ player })
      yield* Node.announce(new Taken({ by: player }))
    }))
    return { owner: owner.get, coins: Effect.map(floor.all, coins => coins.map(coin => coin.worth)) }
  })
}) {}
const ArenaGame = Node.simulation(Arena, { input: [Pad], emits: [Taken] })
const arena = many(ArenaGame, { room: "room", seats: 2 })

/** A page that keeps every owner it read, predicted and heard. */
class Lobby extends Node.Service<Lobby>()("Lobby", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
    const read = yield* Node.state<readonly (string | null)[]>([])
    const predicted = yield* Node.state<readonly (string | null)[]>([])
    const heard = yield* Node.state<readonly string[]>([])
    yield* Node.connect(match.heard(Taken), ({ by }) => heard.update(all => [...all, by]))
    yield* Node.process(Effect.gen(function*() {
      const sure = Option.getOrNull(yield* match.read(arena => arena.owner))
      const guess = Option.getOrNull(yield* match.predicted(arena => arena.owner))
      yield* read.update(all => [...all, sure])
      yield* predicted.update(all => [...all, guess])
    }))
    return { match, seen: Effect.all({ read: read.get, predicted: predicted.get, heard: heard.get }) }
  })
}) {}
const inLobby = Story.run(Browser.node(Lobby, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)))

/**
 * Both members grab the coin. The rival was first and the page has not heard of it, so the page predicts that the coin
 * is its own until the room answers. `each` runs after every tick of the page.
 */
const race = <Root>({ story, beat, host }: Room<Root, typeof arena>, each: Effect.Effect<void> = Effect.void) =>
  Effect.gen(function*() {
    yield* story.hold(0, Pad.Grab, true)
    for (let i = 0; i < 15; i++) {
      yield* story.tick()
      yield* each
      yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
    }
    expect(host.session.read(arena => arena.owner)).toBe("1")
  })

describe("reading a session that predicts", () => {
  it("draws a node of the session as it is predicted, with what is confirmed beside it", () => {
    const drawn: string[] = []
    class ArenaView extends Node.Service<ArenaView>()("ArenaView", {
      make: ({ owner, coins }: Node.Observed<typeof Arena>) => Canvas.paint(Effect.fnUntraced(function*() {
        const agreed = yield* Node.confirmed(owner)
        drawn.push(`${yield* owner}/${agreed}`)
        // The coin is gone from the prediction and still there in the other state, which never contradicts itself.
        expect(yield* Node.confirmed(coins)).toEqual(agreed === null ? [5] : [])
        return null
      }))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() { yield* Node.follow(Arena, ArenaView, { in: yield* Session.add("Arena", arena.game, { at: Session.room("room") }) }) })
    }) {}
    const view = Browser.surface(Page, { size: [10, 10] })
    return inRoom(arena, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])), room => Effect.gen(function*() {
      yield* race(room, Effect.sync(() => void room.story.paint(view)))
      expect(changes(drawn)).toEqual(["0/null", "1/1"])
    }))
  })

  it("tells a node of the page what is confirmed, and what is predicted when it asks for that", () =>
    inRoom(arena, inLobby, room => Effect.gen(function*() {
      const read: unknown[] = [], predicted: unknown[] = []
      yield* race(room, Effect.gen(function*() {
        read.push(yield* room.story.read(lobby => lobby.match.read(arena => arena.owner)))
        predicted.push(yield* room.story.read(lobby => lobby.match.predicted(arena => arena.owner)))
      }))
      // What a view of the page draws, what its node read, and what it heard.
      expect(changes(read.map(it => Option.getOrThrow(it as Option.Option<unknown>)))).toEqual([null, "1"])
      expect(changes(predicted.map(it => Option.getOrThrow(it as Option.Option<unknown>)))).toEqual(["0", "1"])
      const seen = yield* room.story.read(lobby => lobby.seen)
      expect(changes(seen.read)).toEqual([null, "1"])
      expect(changes(seen.predicted)).toEqual([null, "0", "1"])
      expect(seen.heard).toEqual(["1"])
    })))

  it("saves and records what is confirmed", () =>
    inRoom(arena, inLobby, room => Effect.gen(function*() {
      const saved: string[] = []
      yield* race(room, Effect.gen(function*() {
        saved.push(Option.getOrThrow(yield* room.story.read(lobby => lobby.match.checkpoint)))
      }))
      const reopened = yield* Story.simulate(ArenaGame)
      const owners = saved.map(checkpoint => {
        reopened.restore(checkpoint)
        return reopened.read(arena => arena.owner)
      })
      expect(changes(owners)).toEqual([null, "1"])
      const recording = Option.getOrThrow(yield* room.story.read(lobby => lobby.match.recording))
      const replayed = yield* Replay.run(ArenaGame, recording)
      expect(replayed.state.game.read(arena => arena.owner)).toBe("1")
    })))

  it("reads both states at any depth of the session", () => {
    const counted = Effect.gen(function*() {
      const n = yield* Node.state(0)
      yield* Node.process(n.update(n => n + 1))
      return { n: n.get }
    })
    class Leaf extends Node.Service<Leaf>()("Leaf", { make: () => counted }) {}
    class Mid extends Node.Service<Mid>()("Mid", { make: () => Effect.asVoid(Leaf.add("Leaf")) }) {}
    class Root extends Node.Service<Root>()("Root", { make: () => Effect.tap(counted, Mid.add("Mid")) }) {}
    const match = many(Node.simulation(Root), { room: "room", seats: 2 })
    const seen: { readonly now: number; readonly agreed: number | undefined }[] = []
    class LeafView extends Node.Service<LeafView>()("LeafView", {
      make: ({ n }: Node.Observed<typeof Leaf>) => Canvas.paint(() =>
        Effect.map(Effect.all({ now: n, agreed: Node.confirmed(n) }), both => (seen.push(both), null)))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const here = yield* Session.add("Match", match.game, { at: Session.room("room") })
        yield* Node.follow(Leaf, LeafView, { in: here })
        return { match: here }
      })
    }) {}
    const view = Browser.surface(Page, { size: [10, 10] })
    return inRoom(match, Story.run(view).pipe(Effect.provide(Canvas.layer)), ({ story }) => Effect.gen(function*() {
      story.paint(view)
      const { now, agreed } = seen[0]!
      expect(agreed).toBeLessThan(now)
      expect(yield* story.read(page => page.match.predicted(() => Node.tick))).toEqual(Option.some(now))
      expect(yield* story.read(page => page.match.predicted(root => root.n))).toEqual(Option.some(now))
      expect(yield* story.read(page => page.match.read(root => root.n))).toEqual(Option.some(agreed))
      expect(yield* story.read(page => page.match.tick)).toBe(agreed)
    }))
  })

  it("has one state in a session of this machine alone", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Page extends Node.Service<Page>()("Page", {
        make: () => Effect.map(Session.add("Arena", ArenaGame), match => ({ match }))
      }) {}
      const story = yield* Story.run(Browser.node(Page, h => h.div.children("page"))).pipe(Effect.provide(Input.layer(PadKeys)))
      yield* story.press(0, Pad.Grab)
      expect(yield* story.look(Arena, arena => arena.owner)).toBe("0")
      expect(yield* story.read(page => page.match.read(arena => arena.owner))).toEqual(Option.some("0"))
      expect(yield* story.read(page => page.match.predicted(arena => arena.owner))).toEqual(Option.some("0"))
    }))))

  it("shows a tool an earlier tick of a session as it was kept, in both states", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Clock extends Node.Service<Clock>()("Clock", {
        make: Effect.fnUntraced(function*() {
          const at = yield* Node.state(0)
          yield* Node.process(at.update(n => n + 1))
          return { at: at.get }
        })
      }) {}
      class Page extends Node.Service<Page>()("Page", {
        make: () => Effect.asVoid(Session.add("Clock", Node.simulation(Clock)))
      }) {}
      const open = page(above(Page as unknown as Kind, {}, { actions: [], defaults: () => [] }, []), {}, Context.empty(), {
        globals: new Set(), hold: () => ({ move: () => {}, end: () => {} })
      })
      const [path, session] = [...open.sessions][0]!
      for (let i = 0; i < 4; i++) yield* open.beat({ "0": Input.neutral })
      const then = new Map([[path, session.running!.state]])
      for (let i = 0; i < 6; i++) yield* open.beat({ "0": Input.neutral })
      const read = (past?: typeof then) => {
        const { now, confirmed } = open.frame(past).sources.get(path)!
        return [now, confirmed].map(({ tick, game }) => [tick, game!.read(clock => (clock as { readonly at: number }).at)])
      }
      expect(read()).toEqual([[10, 10], [10, 10]])
      expect(read(then)).toEqual([[4, 4], [4, 4]])
      yield* open.close
    }))))
})

describe("a page around a session that predicts", () => {
  /** Starts one Effect in its life, and writes down for whom. */
  const started: string[] = []
  class Fanfare extends Node.Service<Fanfare>()("Fanfare", {
    make: ({ owner }: { readonly owner: string }) => Node.fork(Effect.sync(() => void started.push(owner)))
  }) {}

  it("starts something only for the confirmed owner, whether it heard of them or saw them", () => {
    started.length = 0
    class Watching extends Node.Service<Watching>()("Watching", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Arena", arena.game, { at: Session.room("room") })
        const heard = yield* Node.group("Heard", Fanfare), seen = yield* Node.group("Seen", Fanfare)
        yield* Node.connect(match.heard(Taken), ({ by }) => heard.spawn({ owner: `heard ${by}` }))
        yield* Node.process(Effect.gen(function*() {
          const owner = Option.getOrNull(yield* match.read(arena => arena.owner))
          if (owner !== null && (yield* seen.all).length === 0) yield* seen.spawn({ owner: `saw ${owner}` })
        }))
      })
    }) {}
    return inRoom(arena, Story.run(Browser.node(Watching, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys))), room => Effect.gen(function*() {
      const stood: (string | undefined)[] = []
      yield* race(room, Effect.gen(function*() { stood.push(yield* room.story.look(Podium, podium => podium.player)) }))
      expect(changes(stood)).toEqual(["0", "1"])
      expect(started).toEqual(["heard 1", "saw 1"])
    }))
  })

  it("leaves the room on the result the room agreed on", () => {
    // The page shows the result on its own once it reads one, which ends the session.
    class Table extends Node.Service<Table>()("Table", {
      make: () => Effect.map(Session.add("Arena", arena.game, { at: Session.room("room") }), match => ({ match }))
    }) {}
    class Result extends Node.Service<Result>()("Result", {
      make: Effect.fnUntraced(function*() {
        const winner = yield* Node.state<string | null>(null)
        const tables = yield* Node.group("Table", Table)
        yield* tables.spawn()
        yield* Node.process(Effect.gen(function*() {
          for (const { match } of yield* tables.all) {
            const owner = Option.getOrNull(yield* match.read(arena => arena.owner))
            if (owner === null) continue
            yield* winner.set(owner)
            yield* tables.free()
          }
        }))
        return { winner: winner.get }
      })
    }) {}
    return inRoom(arena, Story.run(Browser.node(Result, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys))), room => Effect.gen(function*() {
      yield* race(room)
      expect(yield* room.story.read(result => result.winner)).toBe("1")
      expect(room.links()).toEqual({ joined: 1, left: 1 })
    }))
  })
})

const Way = Input.actions("Street", {
  Walk: Input.axis(),
  Leave: Input.button(),
  Ring: Input.button(),
  Deal: Input.button(),
  Jump: Input.button()
})
const WayKeys = Input.bind(Way, {
  Walk: [Input.keys("KeyA", "KeyD")],
  Leave: [Input.key("KeyX")],
  Ring: [],
  Deal: [Input.key("Enter")],
  Jump: [Input.key("Enter")]
})

describe("a panel of the page over a session that predicts", () => {
  /** A street to walk in, with a door that somebody can shut. */
  class Street extends Node.Service<Street>()("Street", {
    make: Effect.fnUntraced(function*() {
      const walked = yield* Node.state(0), claps = yield* Node.state(0)
      yield* Node.connect(Player.anyone.pressed(Way.Leave), () => claps.update(n => n + 1))
      yield* Node.process(Effect.gen(function*() {
        for (const { id: player } of yield* Player.all) {
          const { Walk } = yield* Player.of(player).read(Way)
          yield* walked.update(n => n + Walk)
        }
      }))
      return { walked: walked.get, claps: claps.get }
    })
  }) {}
  const street = many(Node.simulation(Street, { input: [Way] }), { room: "room", seats: 2 })
  const walked = (story: Story.Local) => story.look(Street, street => street.walked)

  it("holds the stick from the tick after it opened, and gives it back when it closes", () => {
    class Panel extends Node.Service<Panel>()("Panel", { make: () => Seat.anyone.capture([Way.Walk]) }) {}
    class Town extends Node.Service<Town>()("Town", {
      make: Effect.fnUntraced(function*() {
        yield* Session.add("Street", street.game, { at: Session.room("room") })
        const panels = yield* Node.group("Panels", Panel)
        yield* Node.connect(Seat.anyone.pressed(Way.Ring), Effect.fnUntraced(function*() {
          if ((yield* panels.all).length > 0) yield* panels.free()
          else yield* panels.spawn()
        }))
      })
    }) {}
    return inRoom(street, Story.run(Browser.node(Town, h => h.div())).pipe(Effect.provide(Input.layer(WayKeys))), ({ story, play }) =>
      Effect.gen(function*() {
        yield* story.hold(0, Way.Walk, 1)
        yield* play(3)
        const before = (yield* walked(story))!
        expect(before).toBeGreaterThan(0)
        yield* story.click(Town, Way.Ring)
        yield* play(1)
        // The tick that opened the panel was routed before it was there.
        expect(yield* walked(story)).toBe(before + 1)
        yield* play(4)
        expect(yield* walked(story)).toBe(before + 1)
        yield* story.click(Town, Way.Ring)
        yield* play(4)
        expect(yield* walked(story)).toBe(before + 4)
      }))
  })

  it("leaves a key it shares with the page to the page once it is gone", () => {
    // Both answer to Enter. The square takes the deal for the panel, so while the panel is open nobody jumps.
    class Panel extends Node.Service<Panel>()("Panel", {
      make: Effect.fnUntraced(function*({ deal }: { readonly deal: Effect.Effect<void> }) {
        yield* Node.connect(Seat.anyone.pressed(Way.Deal), () => deal)
      })
    }) {}
    class Square extends Node.Service<Square>()("Square", {
      make: Effect.fnUntraced(function*() {
        yield* Seat.anyone.capture([Way.Deal])
        const deals = yield* Node.state(0)
        const panels = yield* Node.group("Panels", Panel)
        yield* panels.spawn({ deal: deals.update(n => n + 1) })
        return { deals: deals.get, close: panels.free() }
      })
    }) {}
    class Place extends Node.Service<Place>()("Place", {
      make: Effect.fnUntraced(function*() {
        const square = yield* Square.add("Square"), jumps = yield* Node.state(0)
        yield* Node.connect(Seat.anyone.pressed(Way.Jump), () => jumps.update(n => n + 1))
        return { done: Effect.all([square.deals, jumps.get]), close: square.close }
      })
    }) {}
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(Browser.node(Place, h => h.div())).pipe(Effect.provide(Input.layer(WayKeys)))
      yield* story.tap(0, Input.key("Enter"))
      expect(yield* story.read(place => place.done)).toEqual([1, 0])
      yield* story.click(Place, place => place.close)
      yield* story.tap(0, Input.key("Enter"))
      expect(yield* story.read(place => place.done)).toEqual([1, 1])
    })))
  })

  it("lets no click through to the match while it holds everything back", () => {
    class Show extends Node.Service<Show>()("Show", {
      make: () => Effect.andThen(Seat.anyone.capture("all"), Node.after("0.25 seconds", Node.free))
    }) {}
    class Fair extends Node.Service<Fair>()("Fair", {
      make: Effect.fnUntraced(function*() {
        yield* Session.add("Street", street.game, { at: Session.room("room") })
        const shows = yield* Node.group("Shows", Show)
        return { start: Effect.asVoid(shows.spawn()) }
      })
    }) {}
    return inRoom(street, Story.run(Browser.node(Fair, h => h.div())).pipe(Effect.provide(Input.layer(WayKeys))), ({ story, play }) =>
      Effect.gen(function*() {
        yield* story.click(Fair, fair => fair.start)
        const clap = Effect.gen(function*() {
          yield* story.click(Street, Way.Leave)
          yield* play(1)
          return yield* story.look(Street, street => street.claps)
        })
        expect(yield* clap).toBe(0)
        yield* play(20)
        expect(yield* story.look(Show, () => true)).toBeUndefined()
        expect(yield* clap).toBe(1)
      }))
  })
})

describe("a node that only the prediction has", () => {
  it("takes a click and a message", () => {
    const Stage = Input.actions("Stage", { Bow: Input.button() })
    const StageKeys = Input.bind(Stage, { Bow: [] })
    class Say extends Message.player("Stage.Say", { text: Schema.String }) {}
    class Speaker extends Node.Service<Speaker>()("Speaker", {
      make: Effect.fnUntraced(function*() {
        const said = yield* Node.state<readonly string[]>([]), bows = yield* Node.state(0)
        yield* Node.connect(Player.anyone.told(Say), ({ data }) => said.update(all => [...all, data.text]))
        yield* Node.connect(Player.anyone.pressed(Stage.Bow), () => bows.update(n => n + 1))
        return { done: Effect.all({ said: said.get, bows: bows.get }) }
      })
    }) {}
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.fnUntraced(function*() {
        const speakers = yield* Node.group("Speakers", Speaker)
        yield* Node.connect(Player.anyone.pressed(Pad.Grab), () => speakers.spawn())
        return { speakers: Effect.flatMap(speakers.all, Effect.forEach(speaker => speaker.done)) }
      })
    }) {}
    const match = many(Node.simulation(Hall, { input: [Pad, Stage], accepts: [Say] }), { room: "room", seats: 2 })
    class Town extends Node.Service<Town>()("Town", {
      make: () => Effect.map(Session.add("Hall", match.game, { at: Session.room("room") }), match => ({ match }))
    }) {}
    const open = Story.run(Browser.node(Town, h => h.div.children("town"))).pipe(Effect.provide(Input.layer(PadKeys, StageKeys)))
    return inRoom(match, open, ({ story, host, play }) => Effect.gen(function*() {
      yield* story.click(Hall, Pad.Grab)
      yield* play(1)
      expect(yield* story.read(town => town.match.read(hall => hall.speakers))).toEqual(Option.some([]))
      yield* story.click(Speaker, Stage.Bow)
      yield* story.click(Speaker, new Say({ text: "Friends" }))
      yield* play(1)
      const done = { said: ["Friends"], bows: 1 }
      expect(yield* story.look(Speaker, speaker => speaker.done)).toEqual(done)
      yield* play(10)
      expect(host.session.read(hall => hall.speakers)).toEqual([done])
    }))
  })
})
