/** How a node with a turn in each Nth tick looks on a page, whatever the display and the network do. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Mat3, Vec2 } from "arcadekit/math"
import { Room } from "arcadekit/server"
import { Spatial2D } from "arcadekit/spatial"
import { Story, TestNetwork } from "arcadekit/testing"

const run = <A>(test: Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<A>)
const Pad = Input.actions("Pad", { Fire: Input.button() })

/** Where all circles are. */
const dots = (nodes: readonly Canvas.Node[], above: Mat3.Mat3 = Mat3.identity): readonly Vec2.Vec2[] => nodes.flatMap(node =>
  node._tag === "Group" ? dots(node.children, node.transform ? Mat3.multiply(above, node.transform) : above)
    : node._tag === "Circle" ? [Mat3.transformPoint(above, Vec2.make(node.x, node.y))] : [])

class Post extends Node.Service<Post>()("Post", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}

describe("a node with fewer turns on a page", () => {
  for (const every of [4, 8]) for (const rate of [20, 30, 50, 60, 75, 144]) it(`goes at an even speed with a turn in each ${every}th tick at ${rate} pictures a second`, () => run(Effect.gen(function*() {
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 0 })
        yield* Spatial2D.awakeNear(Post, [{ within: 1e6, every }])
        yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, x: at.x + 60 * dt }))))
      })
    }) {}
    class Road extends Node.Service<Road>()("Road", { make: Effect.asVoid(Effect.andThen(Post.add("Post"), Foe.add("Foe"))) }) {}
    class FoeView extends Node.Service<FoeView>()("FoeView", {
      make: (_: Node.Observed<typeof Foe>) => Effect.asVoid(Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" }))
    }) {}
    class RoadView extends Node.Service<RoadView>()("RoadView", { make: (_: Node.Observed<typeof Road>) => Node.follow(Foe, FoeView) }) {}
    const page = Browser.game(Node.simulation(Road, { players: 1 }), RoadView, { size: [100, 100] }), story = yield* Story.run(page)
    let ticks = 0
    const seen: number[] = []
    for (let picture = 1; picture < 2 * rate; picture++) {
      const now = picture * 60 / rate, due = Math.floor(now) - ticks
      if (due > 0) yield* story.tick(due)
      ticks += due
      seen.push(dots(story.paint(page, { alpha: now - ticks, size: [0, 0] }) as readonly Canvas.Node[])[0]!.x)
    }
    // It takes a few turns until it is as far behind as it stays.
    const from = rate
    for (let nth = from; nth < seen.length; nth++) expect(seen[nth]! - seen[nth - 1]!, `picture ${nth}`).toBeCloseTo(60 / rate, 5)
  })))

  it("is not taken for another one when a correction gives its number away", () => run(Effect.gen(function*() {
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
        const place = yield* Node2D.place({ x, y: 0 })
        yield* Spatial2D.awakeNear(Post, [{ within: 1e6, every: 4 }])
        yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(at => ({ ...at, y: at.y + 60 * dt }))))
        yield* Node.after("1 second", Node.free)
      })
    }) {}
    class Hand extends Node.Service<Hand>()("Hand", {
      make: Effect.gen(function*() {
        const foes = yield* Node.group("Foes", Foe), { slot } = yield* Player.Me
        yield* Node.connect(Input.pressed(Pad.Fire), () => foes.spawn({ x: 2000 * slot }))
      })
    }) {}
    class Road extends Node.Service<Road>()("Road", { make: Effect.asVoid(Effect.andThen(Post.add("Post"), Player.each("Hands", Hand))) }) {}
    const Game = Node.simulation(Road, { input: [Pad] })
    class FoeView extends Node.Service<FoeView>()("FoeView", {
      make: (_: Node.Observed<typeof Foe>) => Effect.asVoid(Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" }))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() { yield* Node.follow(Foe, FoeView, { in: yield* Session.add("Match", Game, { at: Session.room("road") }) }) })
    }) {}
    const page = Browser.surface(Page, { size: [100, 100] }), room = yield* Room.open(Game, { name: "road" }), links: TestNetwork.Link[] = []
    const connect = () => Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 4 })
      links.push(link)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
      return link.client
    })
    const open = Story.run(page).pipe(
      Effect.provide(Input.layer(Input.bind(Pad, { Fire: [Input.key("Space")] }))), Effect.provideService(Session.Transport, { connect })
    )
    const pages = [yield* open, yield* open]
    let both = 0
    for (let step = 0; step < 300; step++) {
      for (const [nth, story] of pages.entries()) if (step > 30 && (step % 40 === 0 || step % 40 === 11 + 3 * nth)) yield* story.press(0, Pad.Fire)
      for (const story of pages) yield* story.tick()
      for (const link of links) link.advance()
      yield* Effect.yieldNow
      yield* room.advance
      yield* Effect.yieldNow
      for (const story of pages) for (const alpha of [0.5, 1]) {
        const seen = dots(story.paint(page, { alpha, size: [0, 0] }) as readonly Canvas.Node[])
        if (new Set(seen.map(({ x }) => Math.round(x))).size > 1) both++
        for (const { x } of seen) expect(Math.min(Math.abs(x), Math.abs(x - 2000)), `step ${step}`).toBeLessThan(1)
      }
    }
    expect(both).toBeGreaterThan(200)
  })), 60_000)
})
