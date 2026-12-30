/** What the nodes of a page draw of a game: each where it is between two ticks, in order, and without changing anything. */
import { Effect } from "effect"
import { expect, it } from "vitest"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D, type Renderer } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Wheel extends Node.Service<Wheel>()("Wheel", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: Node2D.At }) {
    yield* Node2D.place(at)
    return { size: 2 }
  })
}) {}
class Car extends Node.Service<Car>()("Car", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0, angle: 3 })
    yield* Wheel.add("Front", { at: { x: 1, y: 0 } })
    yield* Node.process(place.update(pose => ({ x: pose.x + 10, y: 0, angle: pose.angle + 0.4 })))
    return { x: Effect.map(place.get, ({ x }) => x) }
  })
}) {}
class Road extends Node.Service<Road>()("Road", { make: () => Car.add("Car") }) {}
const Game = Node.simulation(Road)

const size = [100, 100] as const
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
const dot = (name: string, fill: string) => Draw2D.Circle.add(name, { x: 0, y: 0, radius: 1, fill })

interface Spot { readonly key: string; readonly fill: string; readonly x: number; readonly y: number; readonly angle: number }
/** Every dot that is drawn, in order, with its place on the surface and the name its renderer knows it by. */
const spots = (nodes: readonly Canvas.Node[], above: Node2D.Pose = { x: 0, y: 0, angle: 0 }, names = ""): readonly Spot[] =>
  nodes.flatMap(node => {
    const key = `${names}/${node.key}`
    if (node._tag === "Circle") return [{ key, fill: String(node.fill), ...above }]
    if (node._tag !== "Group") throw new Error(`Expected dots and groups, and there is a ${node._tag}`)
    const m = node.transform
    return spots(node.children, m ? Node2D.compose(above, { x: m[6], y: m[7], angle: Math.atan2(m[1], m[0]) }) : above, key)
  })
const drawn = <R>(story: Story.Local<any>, view: Renderer.Surfaced<any, R>, at?: Story.PaintOptions) =>
  spots(story.paint(view, at) as readonly Canvas.Node[])

class CarView extends Node.Service<CarView>()("CarView", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Car>) {
    yield* dot("Body", "red")
    yield* Node.follow(Wheel, WheelView)
  })
}) {}
class WheelView extends Node.Service<WheelView>()("WheelView", {
  make: (_: Node.Observed<typeof Wheel>) => dot("Tyre", "black")
}) {}
class Shade extends Node.Service<Shade>()("Shade", {
  make: (_: Node.Observed<typeof Car>) => dot("Shade", "gray")
}) {}

it("draws in the order the page says it, each node where it is between two ticks", () => run(Effect.gen(function*() {
  class RoadView extends Node.Service<RoadView>()("RoadView", {
    make: Effect.fnUntraced(function*(_: Node.Observed<typeof Road>) {
      // Two nodes of the page may follow one of the game.
      yield* Node.follow(Car, Shade)
      yield* Node.follow(Car, CarView)
      yield* dot("Sign", "white")
    })
  }) {}
  const view = Browser.game(Game, RoadView, { size }), story = yield* Story.run(view)
  yield* story.tick(2)
  const all = drawn(story, view, { alpha: 0.5 })
  expect(all.map(({ fill }) => fill)).toEqual(["gray", "red", "black", "white"])
  const [shade, body, tyre, sign] = all as [Spot, Spot, Spot, Spot]
  // From 3.4 to 3.8, and not the long way round.
  const angle = expect.closeTo(3.6 - 2 * Math.PI, 6)
  expect([shade, body]).toMatchObject([{ x: 15, y: 0, angle }, { x: 15, y: 0, angle }])
  expect(tyre.x).toBeCloseTo(15 + (Math.cos(3.4) + Math.cos(3.8)) / 2)
  expect([sign.x, sign.y]).toEqual([0, 0])
})))

it("names what it draws by the node, whatever else is drawn", () => run(Effect.gen(function*() {
  class Layers extends Node.Service<Layers>()("Layers", {
    make: Effect.fnUntraced(function*() {
      const under = yield* Node.group("Under", Tint), over = yield* Node.group("Over", Tint)
      yield* under.spawn({ fill: "gray" })
      yield* dot("Body", "red")
      yield* dot("Tyre", "black")
      return { clear: under.free(), add: Effect.asVoid(over.spawn({ fill: "blue" })) }
    })
  }) {}
  class Tint extends Node.Service<Tint>()("Tint", { make: ({ fill }: { readonly fill: string }) => dot("Dot", fill) }) {}
  const view = Browser.surface(Layers, { size }), story = yield* Story.run(view)
  const keys = () => new Map(drawn(story, view).map(({ fill, key }) => [fill, key]))
  const first = keys()
  expect([...first.keys()].sort()).toEqual(["black", "gray", "red"])
  expect(new Set(first.values()).size).toBe(3)
  yield* story.click(Layers, layers => layers.clear)
  yield* story.click(Layers, layers => layers.add)
  yield* story.tick()
  const later = keys()
  expect([...later.keys()].sort()).toEqual(["black", "blue", "red"])
  expect([later.get("red"), later.get("black")]).toEqual([first.get("red"), first.get("black")])
  expect([...first.values()]).not.toContain(later.get("blue"))
})))

/** Two places of one page, each with a match of its own. */
class Track extends Node.Service<Track>()("Track", {
  make: Effect.fnUntraced(function*({ at, frozen = false }: { readonly at: Node2D.At; readonly frozen?: boolean }) {
    yield* Node2D.place(at)
    const match = yield* Session.add("Match", Game, { frozen: Effect.succeed(frozen) })
    yield* Node.follow(Car, CarNumber, { in: match })
  })
}) {}
class CarNumber extends Node.Service<CarNumber>()("CarNumber", {
  make: (car: Node.Observed<typeof Car>) => Draw2D.Circle.add("Body", {
    x: 0, y: 0, radius: 1, fill: Effect.map(Node.between(car.x), String)
  })
}) {}

it("draws the match that each node of a page holds where that node is, between the last two ticks of that match", () =>
  run(Effect.gen(function*() {
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.fnUntraced(function*() {
        const tracks = yield* Node.group("Tracks", Track)
        yield* tracks.spawn({ at: { x: 100, y: 0 } })
        yield* tracks.spawn({ at: { x: 500, y: 40 }, frozen: true })
        // This one opens three ticks after the page, so its clock is another one.
        yield* Node.after(`${3 / 60} seconds`, tracks.spawn({ at: { x: 0, y: 90 } }))
      })
    }) {}
    const view = Browser.surface(Hall, { size }), story = yield* Story.run(view)
    yield* story.tick(6)
    const all = drawn(story, view, { alpha: 0.5, size: [600, 100] })
    expect(all).toMatchObject([{ x: 155, y: 0, fill: "55" }, { x: 500, y: 40, fill: "0" }, { x: 25, y: 90, fill: "25" }])
    expect(new Set(all.map(({ key }) => key)).size).toBe(3)
  })))

it("does not let a drawing change the page", () => run(Effect.gen(function*() {
  class Counter extends Node.Service<Counter>()("Counter", {
    make: Effect.fnUntraced(function*() {
      const draws = yield* Node.state(0)
      yield* Canvas.paint(() => Effect.as(draws.update(n => n + 1), null))
      return { draws: draws.get }
    })
  }) {}
  const view = Browser.surface(Counter, { size }), story = yield* Story.run(view)
  expect(() => story.paint(view)).toThrow("A view reads the game")
  expect(yield* story.read(counter => counter.draws)).toBe(0)
})))

it("tells a node how large the surface is that it is on, wherever the node is", () => run(Effect.gen(function*() {
  class Badge extends Node.Service<Badge>()("Badge", {
    make: () => Canvas.paint(({ circle, size: [width, height] }) => circle("dot", { x: 0, y: 0, radius: 1, fill: `${width} by ${height}` }))
  }) {}
  class Frame extends Node.Service<Frame>()("Frame", { make: () => Badge.add("Badge") }) {}
  const fixed = Browser.surface(Frame, { size: [320, 180] }), filled = Browser.surface(Frame, { size: "fill" })
  const story = yield* Story.run(fixed)
  expect(drawn(story, fixed)).toMatchObject([{ fill: "320 by 180" }])
  // A surface that fills its element has the size of that element.
  expect(drawn(story, filled, { size: [64, 48] })).toMatchObject([{ fill: "64 by 48" }])
})))

/** Everything that is drawn, in order, with how much of it is seen. */
const seen = (nodes: readonly Canvas.Node[], through = 1): readonly (readonly [fill: string, seen: number])[] => nodes.flatMap(node => {
  if (node._tag === "Circle") return [[node.fill, through] as const]
  if (node._tag === "Paint") return [["particles", through] as const]
  if (node._tag !== "Group") throw new Error(`Expected dots and groups, and there is a ${node._tag}`)
  return seen(node.children, through * (node.opacity ?? 1))
})

it("hides a node with all below it, or lets what is behind them through", () => run(Effect.gen(function*() {
  let shows = true, asked = 0
  class Part extends Node.Service<Part>()("Part", {
    make: Effect.fnUntraced(function*({ opacity, over }: { readonly opacity: number; readonly over: boolean }) {
      if (over) yield* Draw2D.layer
      yield* dot("Before", "red")
      yield* Draw2D.item({ opacity })
      yield* Draw2D.Circle.add("Own", { x: 0, y: 0, radius: 1, fill: "lime", opacity: 0.5 })
    })
  }) {}
  class Whole extends Node.Service<Whole>()("Whole", {
    make: Effect.fnUntraced(function*() {
      yield* Node2D.place({ x: 5, y: 5 })
      yield* Canvas.paint(h => {
        asked++
        return h.circle("hand", { x: 0, y: 0, radius: 1, fill: "blue" })
      })
      // It counts for the whole node, also for what was said before.
      yield* Draw2D.item({ visible: Effect.sync(() => shows), opacity: 0.8 })
      yield* Part.add("Half", { opacity: 0.5, over: false })
      yield* Part.add("None", { opacity: 0, over: false })
      yield* Part.add("Over", { opacity: 0.25, over: true })
      const sparks = yield* Draw2D.Particles.add("Sparks", { capacity: 1, lifetime: [9, 9], speed: [0, 0], size: [1, 1], colors: [0] })
      yield* sparks.burst(1)
      yield* Draw2D.Camera.add("Camera", { zoom: 3 })
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* dot("Outside", "white")
      yield* Whole.add("Whole")
    })
  }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const paint = () => story.paint(view) as readonly Canvas.Node[]
  // The spark is there from the first tick on, and an emitter without any is not drawn.
  yield* story.tick(1)
  const near = (list: readonly (readonly [string, number])[]) => list.map(([fill, seen]) => [fill, expect.closeTo(seen, 6)])
  expect(seen(paint())).toEqual(near([
    ["white", 1], ["blue", 0.8], ["red", 0.4], ["lime", 0.2], ["red", 0], ["lime", 0], ["particles", 0.8], ["red", 0.2], ["lime", 0.1]
  ]))
  shows = false
  asked = 0
  // What is hidden is not asked what it draws, and its camera still looks.
  expect(seen(paint())).toEqual([["white", 1]])
  expect(asked).toBe(0)
  expect(paint()[0]).toMatchObject({ _tag: "Group", transform: [3, 0, 0, 0, 3, 0, 35, 35, 1] })
})))

it("refuses to show more of a node than all of it", () => run(Effect.gen(function*() {
  class Ghost extends Node.Service<Ghost>()("Ghost", { make: () => Draw2D.item({ opacity: 1.5 }) }) {}
  const view = Browser.surface(Ghost, { size }), story = yield* Story.run(view)
  expect(() => story.paint(view)).toThrow("Invalid opacity 1.5")
})))
