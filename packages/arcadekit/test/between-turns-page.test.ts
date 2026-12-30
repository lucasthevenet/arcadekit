/** What a page shows of a node that has a turn in each Nth tick only, and what a game with such nodes does in a room. */
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Room } from "arcadekit/server"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"
import { Story, TestNetwork } from "arcadekit/testing"
import { everywhere, quiet, they } from "./everywhere.ts"
import { many } from "./hosting.ts"
import { inRoom, pressing } from "./page-room.ts"

const run = <A>(test: Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<A>)
const size = [100, 100] as const
const Pad = Input.actions("Tiers", { Go: Input.button() })

describe("a page between two turns", () => {
  it("shows the same to every node that asks, and what is carried stays where it is carried", () => run(Effect.gen(function*() {
    class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 100, y: 0 })
        yield* Spatial2D.awakeNear(Post, [{ within: 1000, every: 4 }])
        yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 60 * dt }))))
        yield* Hat.add("Hat")
        return { me: yield* Node.self }
      })
    }) {}
    class Hat extends Node.Service<Hat>()("Hat", { make: Effect.asVoid(Node2D.place({ x: 0, y: 7 })) }) {}
    // It has a turn in each tick. The one that rides on it has not.
    class Cart extends Node.Service<Cart>()("Cart", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 100, y: 50 })
        yield* Node.process(place.update(at => ({ ...at, x: at.x + 1 })))
        yield* Rider.add("Rider")
      })
    }) {}
    class Rider extends Node.Service<Rider>()("Rider", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 0, y: 5 })
        yield* Spatial2D.awakeNear(Post, [{ within: 1000, every: 4 }])
      })
    }) {}
    class Road extends Node.Service<Road>()("Road", {
      make: Effect.gen(function*() {
        yield* Post.add("Post")
        yield* Cart.add("Cart")
        return { foe: (yield* Foe.add("Foe")).me }
      })
    }) {}
    const seen: Record<string, number[]> = { Foe: [], Hat: [], Cart: [], Rider: [], asked: [] }
    const spy = (name: string) => Canvas.paint(() => Effect.map(Node2D.pose, ({ x }) => (seen[name]!.push(x), null)))
    class FoeView extends Node.Service<FoeView>()("FoeView", { make: (_: Node.Observed<typeof Foe>) => spy("Foe") }) {}
    class HatView extends Node.Service<HatView>()("HatView", { make: (_: Node.Observed<typeof Hat>) => spy("Hat") }) {}
    class CartView extends Node.Service<CartView>()("CartView", { make: (_: Node.Observed<typeof Cart>) => spy("Cart") }) {}
    class RiderView extends Node.Service<RiderView>()("RiderView", { make: (_: Node.Observed<typeof Rider>) => spy("Rider") }) {}
    class RoadView extends Node.Service<RoadView>()("RoadView", {
      make: Effect.fnUntraced(function*({ foe }: Node.Observed<typeof Road>) {
        yield* Node.follow(Foe, FoeView)
        yield* Node.follow(Hat, HatView)
        yield* Node.follow(Cart, CartView)
        yield* Node.follow(Rider, RiderView)
        yield* Canvas.paint(() => Effect.map(Node2D.poseOf(foe), pose => (seen["asked"]!.push(pose!.x), null)))
      })
    }) {}
    const view = Browser.game(Node.simulation(Road, { players: 1 }), RoadView, { size }), story = yield* Story.run(view)
    for (let tick = 0; tick < 40; tick++) {
      yield* story.tick()
      for (const alpha of [0.25, 0.5, 0.75, 1]) story.paint(view, { alpha, size: [0, 0] })
    }
    const steps = (all: readonly number[]) => all.slice(33).map((x, i) => x - all[i + 32]!)
    expect(seen["Foe"]!.length).toBe(160)
    for (const step of steps(seen["Foe"]!)) expect(step).toBeCloseTo(0.25, 6)
    expect(seen["asked"]!.slice(32)).toEqual(seen["Foe"]!.slice(32))
    expect(seen["Hat"]!.slice(32)).toEqual(seen["Foe"]!.slice(32))
    expect(seen["Rider"]).toEqual(seen["Cart"])
  })))

  it("does not take what the page keeps for a guess, because of a clock that goes by one", () => {
    class Coin extends Node.Service<Coin>()("Coin", {
      make: Effect.gen(function*() {
        const owner = yield* Node.state<string | null>(null)
        yield* Node.connect(Player.anyone.pressed(Pad.Go), ({ by }) => Effect.flatMap(owner.get, now => now === null ? owner.set(by) : Effect.void))
        return { owner: owner.get }
      })
    }) {}
    const game = many(Node.simulation(Coin, { input: [Pad] }), { room: "room", seats: 2 })
    let slow = 0
    class Slow extends Node.Service<Slow>()("Slow", {
      make: Effect.fnUntraced(function*({ scale }: { readonly scale: Effect.Effect<number> }) {
        yield* Node.timeScale(scale)
        yield* Node.process(Effect.sync(() => { slow++ }))
        yield* Node.every("20 millis", Effect.void)
        // What goes by this clock as well does not hand it on either.
        yield* Node.box("Half", Node.timeScale(0.5), Node.process(Effect.void))
      })
    }) {}
    class Count extends Node.Service<Count>()("Count", {
      make: Effect.gen(function*() {
        const n = yield* Node.state(0)
        yield* Node.process(n.update(n => n + 1))
        return { sure: Node.confirmed(n.get) }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Coin", game.game, { at: Session.room("room") })
        yield* Slow.add("Slow", { scale: Effect.map(match.predicted(coin => coin.owner), owner => Option.getOrNull(owner) === null ? 1 : 0.5) })
        const { sure } = yield* Count.add("Count")
        return { sure }
      })
    }) {}
    const view = Browser.surface(Page, { size })
    return inRoom(game, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(Input.bind(Pad, { Go: [Input.key("KeyE")] }))])), ({ story, beat }) => Effect.gen(function*() {
      yield* story.hold(0, Pad.Go, true)
      let last = -1
      for (let i = 0; i < 12; i++) {
        yield* story.tick()
        const now = yield* story.read(page => page.sure)
        expect(now).toBeGreaterThan(last)
        last = now!
        yield* beat(1, i === 0 ? pressing(Pad.Go) : Input.neutral)
      }
      expect(slow).toBeGreaterThan(5)
    }))
  })
})

describe("tiers in a room", () => {
  class Hero extends Node.Service<Hero>()("Hero", {
    make: Effect.gen(function*() {
      const place = yield* Node3D.place({ x: 0, y: 0, z: 0 })
      yield* Spatial3D.member()
      yield* Node.connect(Input.pressed(Pad.Go), () => place.update(at => ({ ...at, z: at.z > 100 ? 0 : at.z + 45 })))
    })
  }) {}
  class Foe extends Node.Service<Foe>()("Foe", {
    make: Effect.fnUntraced(function*({ n }: { readonly n: number }) {
      const place = yield* Node3D.place({ x: n, y: 0, z: 10 * n }), beats = yield* Node.state(0), rang = yield* Node.state(-1)
      const near = yield* Spatial3D.awakeNear(Hero, [{ within: 20 }, { within: 50, every: 3 }, { within: 90, every: 8 }])
      const stun = yield* Node.timer("80 millis", Effect.flatMap(Node.tick, rang.set))
      yield* Node.every("100 millis", beats.update(n => n + 1))
      yield* Node.connect(Player.anyone.pressed(Pad.Go), () => stun.start())
      yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 60 * dt }))))
      return { x: Effect.map(place.get, ({ x }) => x), beats: beats.get, rang: rang.get, near }
    })
  }) {}
  class Cave extends Node.Service<Cave>()("Cave", {
    make: Effect.gen(function*() {
      yield* Player.each("Heroes", Hero)
      const foes = yield* Node.group("Foes", Foe)
      for (let n = 0; n < 16; n++) yield* foes.spawn({ n })
      return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
    })
  }) {}
  const Game = Node.simulation(Cave, { input: [Pad] })

  it("goes on with the same bytes from every tick in space", () => {
    const Two = Node.simulation(Cave, { input: [Pad], players: 2 })
    everywhere(Two, [...quiet(9), they({ 0: [Pad.Go], 1: [] }), ...Array.from({ length: 7 }, () => they({ 0: [], 1: [] })), they({ 0: [], 1: [Pad.Go] }), they({ 0: [Pad.Go], 1: [Pad.Go] }), ...Array.from({ length: 12 }, () => they({ 0: [], 1: [] }))])
  })

  it("is the same in the room and on each page after late packets and corrections", () => run(Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Game, { at: Session.room("cave") })
        return { progress: match.progress, tick: match.tick, sure: match.read(cave => cave.all), guess: match.predicted(cave => cave.all) }
      })
    }) {}
    const view = Browser.surface(Page, { size }), room = yield* Room.open(Game, { name: "cave" }), links: TestNetwork.Link[] = []
    const connect = () => Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 5 })
      links.push(link)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
      return link.client
    })
    const open = Story.run(view).pipe(
      Effect.provide(Input.layer(Input.bind(Pad, { Go: [Input.key("Space")] }))), Effect.provideService(Session.Transport, { connect })
    )
    const pages = [yield* open, yield* open], history = new Map<number, string>()
    let compared = 0, guessed = 0
    const nears = new Set<string>()
    for (let step = 0; step < 300; step++) {
      if (step % 23 === 0) yield* pages[1]!.press(0, Pad.Go)
      if (step % 37 === 0) yield* pages[0]!.press(0, Pad.Go)
      for (const page of pages) yield* page.tick()
      for (const link of links) link.advance()
      yield* Effect.yieldNow
      yield* room.advance
      yield* Effect.yieldNow
      const [tick, all] = yield* room.read(cave => Effect.all([Node.tick, cave.all]))
      history.set(tick, JSON.stringify(all))
      nears.add(all.map(({ near }) => near).join())
      for (const page of pages) {
        const tick = yield* page.read(it => it.tick), sure = Option.getOrUndefined(yield* page.read(it => it.sure)), known = history.get(tick)
        if (!sure || known === undefined) continue
        expect(JSON.stringify(sure), `tick ${tick}`).toBe(known)
        compared++
        if (JSON.stringify(Option.getOrUndefined(yield* page.read(it => it.guess))) !== known) guessed++
      }
    }
    for (const page of pages) expect(Option.getOrThrow(yield* page.read(it => it.progress)).rollbacks).toBeGreaterThan(3)
    expect(nears.size).toBeGreaterThan(3)
    expect(guessed).toBeGreaterThan(100)
    expect(compared).toBeGreaterThan(300)
  })), 60_000)
})
