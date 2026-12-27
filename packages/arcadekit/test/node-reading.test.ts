/** What a node of a page can ask: a value on its way between two ticks or as it is confirmed, where things are drawn, and on what. */
import { Effect, Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"

const Pad = Input.actions("Ships", { Hit: Input.button(), Sink: Input.button() })
const PadKeys = Input.bind(Pad, { Hit: [Input.key("KeyH")], Sink: [Input.key("KeyS")] })

class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.fnUntraced(function*() {
    yield* Node2D.place({ x: 3, y: 0 })
    return {}
  })
}) {}
/** It goes ten to the right in every tick. */
class Ship extends Node.Service<Ship>()("Ship", {
  make: Effect.fnUntraced(function*({ y }: { readonly y: number }) {
    const at = yield* Node2D.place({ x: 0, y }), hits = yield* Node.state(0)
    yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + 10 })))
    yield* Gun.add("Gun")
    return { me: yield* Node.self, y, hits, x: Effect.map(at.get, ({ x }) => x) }
  })
}) {}
class Sea extends Node.Service<Sea>()("Sea", {
  make: Effect.fnUntraced(function*() {
    const ships = yield* Node.group("Ships", Ship), first = yield* ships.spawn({ y: 0 }), second = yield* ships.spawn({ y: 100 })
    const seen = yield* Node.state<Node2D.Pose | null>(null)
    yield* Node.connect(Player.anyone.pressed(Pad.Hit), () => first.hits.update(n => n + 1))
    yield* Node.connect(Player.anyone.pressed(Pad.Sink), () => ships.free(({ y }) => y === 100))
    yield* Node.process(Effect.flatMap(Node2D.poseOf(second.me), pose => seen.set(pose ?? null)))
    return { x: first.x, second: second.me, seen: seen.get }
  })
}) {}
const Game = Node.simulation(Sea, {
  input: [Pad], shows: { model: Schema.Struct({ x: Schema.Number }), read: sea => Effect.map(sea.x, x => ({ x })) }
})
const size = [320, 180] as const
const none = Option.getOrElse(() => -1)
/** What `ask` gives when the surface is drawn, from inside of that drawing. */
const asked = <A, R>(ask: Effect.Effect<A, never, R>, into: (value: A) => void) =>
  Canvas.paint(() => Effect.map(ask, value => (into(value), null)))

/** Play a page for two ticks and draw it. The ships are at 20 then, and were at 10 a tick before. */
const play = <E>(
  make: Effect.Effect<unknown, never, any>,
  test: (story: Story.Local<any>, draw: (at?: Story.PaintOptions) => void) => Effect.Effect<void, E, any>
) => {
  class Page extends Node.Service<Page>()("Page", { make: () => make }) {}
  const view = Browser.surface(Page, { size })
  return Effect.runPromise(Effect.gen(function*() {
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.tick(2)
    yield* test(story as never, at => void story.paint(view, at))
  }).pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<void>)
}
const match = Session.add("Match", Game)

describe("a value of a match", () => {
  it("is on its way between two ticks, both when it is predicted and when the game shows it", () => {
    const seen: number[][] = []
    return play(Effect.gen(function*() {
      const sea = yield* match
      const predicted = Node.between(Effect.map(sea.predicted(sea => sea.x), none))
      const model = Node.between(Effect.map(sea.model, model => Option.isSome(model) ? model.value.x : -1))
      const read = Node.between(Effect.map(sea.read(sea => sea.x), none))
      yield* asked(Effect.all([predicted, model, read]), values => seen.push(values))
    }), (story, draw) => Effect.gen(function*() {
      draw({ alpha: 0.25 })
      draw()
      expect(seen).toEqual([[12.5, 12.5, 12.5], [20, 20, 20]])
      // Nothing is left of the question about the tick before.
      yield* story.tick()
      draw()
      expect(seen[2]).toEqual([30, 30, 30])
    }))
  })
})

describe("where a node of a page is", () => {
  const seen: Record<string, Node2D.Pose | undefined> = {}
  const saw = (name: string, ask: Effect.Effect<Node2D.Pose | undefined, never, any>) => asked(ask, pose => { seen[name] = pose })
  class GunView extends Node.Service<GunView>()("GunView", {
    make: (_: Node.Observed<typeof Gun>) => saw("gun", Node2D.pose)
  }) {}
  class Badge extends Node.Service<Badge>()("Badge", {
    make: Effect.fnUntraced(function*({ second }: { readonly second: Node.Ref }) {
      yield* Draw2D.layer
      yield* saw("badge", Node2D.pose)
      yield* saw("second from the badge", Node2D.poseOf(second))
    })
  }) {}
  class ShipView extends Node.Service<ShipView>()("ShipView", {
    make: Effect.fnUntraced(function*(ship: Node.Observed<typeof Ship>) {
      if (ship.y === 100) {
        yield* saw("second", Node2D.pose)
        yield* Node.ending(Effect.never)
        return
      }
      // It shakes, which moves what it draws and not what it looks at.
      yield* Node2D.place({ x: 0, y: 1 })
      const second = { node: ship.me.node + 2 }
      yield* saw("first", Node2D.pose)
      yield* saw("second from the first", Node2D.poseOf(second))
      yield* saw("nobody", Node2D.poseOf({ node: 999 }))
      yield* Badge.add("Badge", { second })
      yield* Node.follow(Gun, GunView)
    })
  }) {}
  class Board extends Node.Service<Board>()("Board", {
    make: Effect.fnUntraced(function*() {
      yield* Node2D.place({ x: 1000, y: 0 })
      yield* Node.follow(Ship, ShipView, { in: yield* match })
    })
  }) {}
  const pose = (x: number, y: number) => ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6), angle: 0 })

  it("is where it is drawn, with what it follows and what the page adds", () => play(Board.add("Board"), (_, draw) => Effect.sync(() => {
    draw({ alpha: 0.5 })
    expect(seen).toMatchObject({ first: pose(1015, 1), gun: pose(1018, 1), second: pose(1015, 100) })
    // A picture of its own starts at its own origin.
    expect(seen["badge"]).toEqual(pose(0, 0))
  })))

  it("gives the place of another node of the game where that one is drawn", () => play(Board.add("Board"), (story, draw) => Effect.gen(function*() {
    draw({ alpha: 0.5 })
    expect(seen["second from the first"]).toEqual(seen["second"])
    expect(seen["nobody"]).toBeUndefined()
    // Seen from a layer it is as far from the ship as it is in the game.
    expect(seen["second from the badge"]).toEqual(pose(0, 100))
    yield* story.press(0, Pad.Sink)
    draw({ alpha: 0.5 })
    expect(seen["second from the first"]).toBeUndefined()
    // One that plays its end stays where it was.
    const last = seen["second"]
    yield* story.tick(3)
    draw()
    expect(seen["second"]).toEqual(last)
  })))

  it("finds a node of the page, also in space, and nothing for one that is nowhere", () => {
    let at: unknown[] = [], gone = false
    class Post extends Node.Service<Post>()("Post", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.bind(Effect.sync(() => gone ? undefined : { x: 5, y: 6 }))
        return { me: yield* Node.self, pose: Node2D.pose }
      })
    }) {}
    class Mast extends Node.Service<Mast>()("Mast", {
      make: Effect.fnUntraced(function*() {
        yield* Node3D.place({ x: 1, y: 2, z: 3 })
        return { me: yield* Node.self }
      })
    }) {}
    return play(Effect.gen(function*() {
      const post = yield* Post.add("Post"), mast = yield* Mast.add("Mast")
      yield* asked(Effect.all([Node2D.poseOf(post.me), Node3D.poseOf(mast.me)]), poses => { at = poses })
    }), (_, draw) => Effect.sync(() => {
      draw()
      expect(at).toMatchObject([{ x: 5, y: 6 }, { x: 1, y: 2, z: 3 }])
      gone = true
      draw()
      expect(at).toMatchObject([undefined, { x: 1, y: 2, z: 3 }])
    }))
  })

  it("is known in the game too, by the number of a node", () => play(match, story => Effect.gen(function*() {
    const seen = () => story.look(Sea, sea => sea.seen)
    expect(yield* seen()).toMatchObject({ y: 100 })
    yield* story.press(0, Pad.Sink)
    expect(yield* seen()).toBeNull()
  })))
})

describe("what every machine agrees on", () => {
  it("is what the room has confirmed, where the page has predicted more, and nothing for a node that is not there yet", () => {
    const seen: { readonly hits: number; readonly sure: number | undefined; readonly mixed: number | undefined; readonly at: Node2D.Pose | undefined; readonly now: Node2D.Pose }[] = []
    class ShipView extends Node.Service<ShipView>()("ShipView", {
      make: (ship: Node.Observed<typeof Ship>) => ship.y === 100 ? Effect.void : asked(Effect.all({
        hits: ship.hits.get, sure: Node.confirmed(ship.hits.get), mixed: Node.confirmed(Node.between(ship.x)),
        at: Node.confirmed(Node2D.pose), now: Node2D.pose
      }), one => seen.push(one))
    }) {}
    const online = many(Game, { room: "room", seats: 2 })
    let whole: readonly number[] = []
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.fnUntraced(function*() {
        const sea = yield* Session.add("Match", online.game, { at: Session.room("room") }), x = Effect.map(sea.predicted(sea => sea.x), none)
        yield* Node.follow(Ship, ShipView, { in: sea })
        yield* asked(Effect.all([Node.confirmed(x), Effect.map(sea.read(sea => sea.x), none), x]), all => { whole = all as number[] })
      })
    }) {}
    const view = Browser.surface(Lobby, { size })
    return inRoom(online, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])), ({ story, beat }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Hit, true)
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        story.paint(view, { alpha: 0.5 })
        yield* beat()
      }
      // The hit is on the screen at once and sure some ticks later.
      const agreed = seen.map(({ sure }) => sure)
      expect(seen[0]).toMatchObject({ hits: 1 })
      expect(agreed.indexOf(1)).toBeGreaterThan(2)
      expect(agreed.filter((n, i) => n !== agreed[i - 1]).at(-1)).toBe(1)
      const { mixed, at, now } = seen.at(-1)!
      // A place is that of the confirmed tick, and a number is on its way there from the one confirmed before.
      expect(at!.x % 10).toBe(0)
      expect(mixed).toBe(at!.x - 5)
      expect(now.x - at!.x).toBeGreaterThan(10)
      // A whole match answers the same question the same way.
      expect(whole[0]).toBe(at!.x)
      expect(whole[1]).toBe(at!.x)
      expect(whole[2]).toBeGreaterThan(at!.x)
    }))
  })

  it("is nothing for a node that nobody else knows of yet, and not a mistake", () => {
    let seen: { readonly by: string; readonly sure: boolean }[] = []
    class Shot extends Node.Service<Shot>()("Shot", { make: ({ by }: { readonly by: string }) => Effect.succeed({ by, there: Effect.succeed(true) }) }) {}
    class Duel extends Node.Service<Duel>()("Duel", {
      make: Effect.fnUntraced(function*() {
        const shots = yield* Node.group("Shots", Shot)
        yield* Node.connect(Player.anyone.pressed(Pad.Hit), ({ by: player }) => shots.spawn({ by: player }))
        return {}
      })
    }) {}
    class ShotView extends Node.Service<ShotView>()("ShotView", {
      make: (shot: Node.Observed<typeof Shot>) =>
        asked(Node.confirmed(shot.there), there => seen.push({ by: shot.by, sure: there === true }))
    }) {}
    const online = many(Node.simulation(Duel, { input: [Pad] }), { room: "room", seats: 2 })
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.fnUntraced(function*() { yield* Node.follow(Shot, ShotView, { in: yield* Session.add("Match", online.game, { at: Session.room("room") }) }) })
    }) {}
    const view = Browser.surface(Lobby, { size })
    return inRoom(online, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])), ({ story, beat }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Hit, true)
      yield* story.tick()
      story.paint(view)
      expect(seen).toEqual([{ by: "0", sure: false }])
      // The rival was first, so for a while the number of one shot is that of another one in the confirmed tick.
      yield* beat(1, pressing(Pad.Hit))
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        seen = []
        story.paint(view)
        // Whoever fired first is confirmed first.
        expect(seen.filter(({ sure }) => sure).map(({ by }) => by)).not.toEqual(["0"])
        yield* beat()
      }
      expect(seen).toEqual([{ by: "1", sure: true }, { by: "0", sure: true }])
    }))
  })

  it("is nothing for a node that never was, also when its number went to another one", () => {
    const seen: string[] = []
    class Shot extends Node.Service<Shot>()("Shot", { make: ({ by }: { readonly by: string }) => Effect.succeed({ by, there: Effect.succeed(by) }) }) {}
    /** There is one bullet. */
    class Duel extends Node.Service<Duel>()("Duel", {
      make: Effect.fnUntraced(function*() {
        const shots = yield* Node.group("Shots", Shot)
        yield* Node.connect(Player.anyone.pressed(Pad.Hit), Effect.fnUntraced(function*({ by: player }) {
          if ((yield* shots.all).length === 0) yield* shots.spawn({ by: player })
        }))
        return {}
      })
    }) {}
    class ShotView extends Node.Service<ShotView>()("ShotView", {
      make: Effect.fnUntraced(function*({ by, there }: Node.Observed<typeof Shot>) {
        yield* asked(Node.confirmed(there), there => seen.push(`${by} asks and hears ${there}`))
        yield* Node.ending(Effect.never)
      })
    }) {}
    const online = many(Node.simulation(Duel, { input: [Pad] }), { room: "room", seats: 2 })
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.fnUntraced(function*() { yield* Node.follow(Shot, ShotView, { in: yield* Session.add("Match", online.game, { at: Session.room("room") }) }) })
    }) {}
    const view = Browser.surface(Lobby, { size })
    return inRoom(online, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])), ({ story, beat }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Hit, true)
      yield* story.tick()
      yield* beat(1, pressing(Pad.Hit))
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        seen.length = 0
        story.paint(view)
        yield* beat()
      }
      // The shot of the page plays its end, and the one of the rival has the number it had.
      expect([...seen].sort()).toEqual(["0 asks and hears undefined", "1 asks and hears 1"])
    }))
  })
})

describe("the surface a node is on", () => {
  it("has a size and the cost of the last draw, also between two draws", () => {
    const seen: Browser.Screen[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        yield* asked(Browser.screen, screen => seen.push(screen))
        return { screen: Browser.screen }
      })
    }) {}
    const view = Browser.surface(Page, { size: "fill" })
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(view)
      expect(yield* story.read(page => page.screen)).toEqual({ size: [0, 0], cost: 0, gpuCost: undefined })
      story.paint(view, { size: [300, 200], cost: 4, gpuCost: 7 })
      expect(seen).toEqual([{ size: [300, 200], cost: 4, gpuCost: 7 }])
      expect(yield* story.read(page => page.screen)).toEqual(seen[0])
    }).pipe(Effect.provide(Canvas.layer), Effect.scoped))
  })

  it("is the one that is drawn now, when two of them show one node", () => {
    const costs: number[] = []
    class Inner extends Node.Service<Inner>()("Inner", { make: () => asked(Browser.screen, ({ cost }) => costs.push(cost)) }) {}
    class Outer extends Node.Service<Outer>()("Outer", { make: () => Inner.add("Inner") }) {}
    const outer = Browser.surface(Outer, { size }), inner = Browser.surface(Inner, { size })
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(outer)
      story.paint(inner, { cost: 1 })
      story.paint(outer, { cost: 2 })
      expect(costs).toEqual([1, 2])
    }).pipe(Effect.provide(Canvas.layer), Effect.scoped))
  })

  it("shows nothing, and asks for nothing, until its node says so once", () => {
    let there = false
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        yield* Canvas.paint(h => {
          if (!there) throw new Error("asked too early")
          return h.circle("dot", { x: 0, y: 0, radius: 1, fill: "red" })
        })
        return { there: Effect.sync(() => there) }
      })
    }) {}
    const view = Browser.surface(Page, { size, until: page => page.there })
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(view)
      expect(story.paint(view)).toEqual([])
      there = true
      expect(story.paint(view)).toHaveLength(1)
    }).pipe(Effect.provide(Canvas.layer), Effect.scoped))
  })
})

describe("a page that is one game", () => {
  it("shows the game with a node that follows its root", () => {
    class Fleet extends Node.Service<Fleet>()("Fleet", {
      make: Effect.fnUntraced(function*({ y }: { readonly y: number }) {
        yield* Node2D.place({ x: 0, y })
        const x = yield* Node.state(0)
        yield* Node.process(x.update(n => n + 10))
        return { x: x.get }
      })
    }) {}
    class FleetView extends Node.Service<FleetView>()("FleetView", {
      make: (fleet: Node.Observed<typeof Fleet>) => Draw2D.Circle.add("Dot", { x: Node.between(fleet.x), y: 0, radius: 1, fill: "red" })
    }) {}
    const view = Browser.game(Node.simulation(Fleet), FleetView, { size, props: { y: 7 } })
    return Effect.runPromise(Effect.gen(function*() {
      const story = yield* Story.run(view)
      yield* story.tick(2)
      expect(story.paint(view, { alpha: 0.5 })).toMatchObject([{ _tag: "Group", children: [{ _tag: "Circle", x: 15 }] }])
    }).pipe(Effect.provide(Canvas.layer), Effect.scoped))
  })
})
