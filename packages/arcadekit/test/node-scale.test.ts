/** What `scale` in `Draw2D.item` changes: what is drawn, and where a page says that things are. The game keeps its shape. */
import { Effect, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Mat3, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

const run = <A>(test: Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<A>)
const size = [200, 100] as const
const near = (all: object) => Object.fromEntries(Object.entries(all).map(([name, n]) => [name, expect.closeTo(n, 6)]))
const dot = (name: string, at: Vec2.Vec2 = Vec2.zero) => Draw2D.Circle.add(name, { ...at, radius: 1, fill: name })
const box = (name: string, own: Effect.Effect<unknown, never, any>, ...inside: readonly Effect.Effect<unknown, never, any>[]) =>
  Node.box(name, own as Effect.Effect<void>, Effect.all(inside, { discard: true }) as Effect.Effect<void>)

/** A node of its own, because what a box declares is of the node that writes it. */
class Part extends Node.Service<Part>()("Part", { make: ({ own }: { readonly own: Effect.Effect<unknown, never, any> }) => Effect.asVoid(own) as Effect.Effect<void> }) {}

/** Every dot with the matrix that it is drawn through, and the names of the groups around it. No matrix may be without a way back. */
interface Dot { readonly fill: string; readonly matrix: Mat3.Mat3; readonly path: string }
const dots = (nodes: readonly Canvas.Node[], above: Mat3.Mat3 = Mat3.identity, path = ""): readonly Dot[] => nodes.flatMap(node => {
  if (node._tag === "Circle") return [{ fill: String(node.fill), matrix: Mat3.multiply(above, Mat3.translation(Vec2.make(node.x, node.y))), path }]
  if (node._tag !== "Group") return []
  if (node.transform) expect(Option.isSome(Mat3.inverse(node.transform))).toBe(true)
  return dots(node.children, node.transform ? Mat3.multiply(above, node.transform) : above, `${path}/${node.key}`)
})
const at = ({ matrix }: Dot) => ({ x: matrix[6], y: matrix[7] })
/** The two axes of a dot, as they are drawn. */
const axes = ({ matrix: [a, b, , c, d] }: Dot) => ({ a, b, c, d })

const showing = (inside: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(inside) as Effect.Effect<void, never, Node.Making> }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const paint = (alpha = 1) => story.paint(view, { alpha }) as readonly Canvas.Node[]
  const seen = () => Object.fromEntries(dots(paint()).map(dot => [dot.fill, dot]))
  return { story, view, paint, seen }
})

class Fighter extends Node.Service<Fighter>()("Fighter", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place({ x: 20, y: 30 })
    yield* Node.process(place.update(({ x, y }) => ({ x: x + 10, y, angle: 0 })))
    return { pose: Node2D.pose, squash: Effect.succeed(0.5) }
  })
}) {}
class Ring extends Node.Service<Ring>()("Ring", { make: () => Fighter.add("Fighter") }) {}

describe("a scale", () => {
  it("draws all below a node about its pivot, and leaves the game as it is", () => run(Effect.gen(function*() {
    class FighterView extends Node.Service<FighterView>()("FighterView", {
      make: Effect.fnUntraced(function*(fighter: Node.Observed<typeof Fighter>) {
        yield* Draw2D.item({ scale: Effect.map(Node.between(fighter.squash), n => ({ x: 1 + n, y: 1 - n })), pivot: { x: 0, y: 16 } })
        yield* dot("feet", { x: 0, y: 16 })
        yield* dot("hand", { x: 10, y: 0 })
      })
    }) {}
    class RingView extends Node.Service<RingView>()("RingView", {
      make: (_: Node.Observed<typeof Ring>) => Node.follow(Fighter, FighterView)
    }) {}
    const view = Browser.game(Node.simulation(Ring), RingView, { size }), story = yield* Story.run(view)
    yield* story.tick(2)
    const seen = Object.fromEntries(dots(story.paint(view, { alpha: 0.5 }) as readonly Canvas.Node[]).map(dot => [dot.fill, dot]))
    expect(at(seen.feet!)).toEqual(near({ x: 35, y: 46 }))
    expect(at(seen.hand!)).toEqual(near({ x: 50, y: 38 }))
    expect(axes(seen.hand!)).toEqual(near({ a: 1.5, b: 0, c: 0, d: 0.5 }))
    expect(yield* story.look(Fighter, fighter => fighter.pose)).toEqual({ x: 40, y: 30, angle: 0 })
  })))

  it("leans a turned node over, also in another scale and on one node with it", () => run(Effect.gen(function*() {
    const { seen } = yield* showing(box("Outer", Effect.all([
      Node2D.place({ x: 50, y: 20, angle: 0.3 }), Draw2D.item({ scale: { x: 2, y: 1 } }), Draw2D.item({ scale: 3, pivot: { x: 1, y: 1 } })
    ]), box("Turned", Node2D.place({ x: 4, y: 5, angle: 0.7 }), box("Inner", Draw2D.item({ scale: { x: -1, y: 0.5 } }), dot("red", { x: 2, y: 3 })))))
    const about = (x: number, y: number, scale: Vec2.Vec2) => Mat3.make(scale.x, 0, 0, 0, scale.y, 0, x - x * scale.x, y - y * scale.y, 1)
    const all = [
      Mat3.compose(Vec2.make(50, 20), 0.3), about(0, 0, Vec2.make(2, 1)), about(1, 1, Vec2.make(3, 3)),
      Mat3.compose(Vec2.make(4, 5), 0.7), about(0, 0, Vec2.make(-1, 0.5)), Mat3.translation(Vec2.make(2, 3))
    ].reduce(Mat3.multiply)
    seen().red!.matrix.forEach((n, i) => expect(n).toBeCloseTo(all[i]!, 9))
  })))

  it("shows nothing at 0, and the same objects as before when it comes back", () => run(Effect.gen(function*() {
    let scale = 1
    const { seen } = yield* showing(box("Pop", Draw2D.item({ scale: Effect.sync(() => scale) }), box("Placed", Node2D.place({ x: 5, y: 5 }), dot("red")), dot("blue")))
    const paths = () => Object.values(seen()).map(({ path }) => path), before = paths()
    expect(before).toHaveLength(2)
    scale = 0
    expect(seen()).toEqual({})
    scale = 1.4
    expect(paths()).toEqual(before)
  })))

  it("refuses what is not a finite number", () => run(Effect.gen(function*() {
    for (const [props, said] of [
      [{ scale: NaN }, "Invalid scale \"NaN\""], [{ scale: { x: 1, y: Infinity } }, "Invalid scale {\"x\":\"1\",\"y\":\"Infinity\"}"],
      [{ scale: 2, pivot: { x: NaN, y: 0 } }, "Invalid pivot at NaN, 0"]
    ] as const) {
      const { paint } = yield* showing(box("Wrong", Draw2D.item({ ...props, scale: Effect.succeed(props.scale) }), dot("red")))
      expect(() => paint()).toThrow(said)
    }
  })))
})

describe("where a page says that things are", () => {
  /** What is asked while a picture is drawn. */
  const asking = (inside: (say: (name: string, what: Effect.Effect<unknown, never, any>) => Effect.Effect<unknown, never, any>) => Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
    const said: Record<string, any> = {}
    const { paint } = yield* showing(inside((name, what) =>
      Part.add(name, { own: Canvas.paint(() => Effect.as(Effect.map(what as Effect.Effect<unknown>, answer => { said[name] = answer }), null)) })))
    paint()
    return said
  })

  it("is where they are drawn, and an angle is where the x axis points", () => run(Effect.gen(function*() {
    let muzzle!: Node.Ref
    const said = yield* asking(say => Effect.all([
      box("Fighter", Effect.all([Node2D.place({ x: 100, y: 50 }), Draw2D.item({ scale: { x: -1, y: 1 } })]),
        say("own", Node2D.pose),
        box("Muzzle", Effect.all([Node2D.place({ x: 12, y: -4, angle: 0.25 }), Effect.map(Node.self, self => { muzzle = self })]), say("muzzle", Node2D.pose))),
      box("Far", Node2D.place({ x: 1, y: 2, angle: 1 }), say("from afar", Effect.suspend(() => Node2D.poseOf(muzzle))))
    ]))
    const angle = Math.PI - 0.25
    expect(said.own).toEqual(near({ x: 100, y: 50, angle: Math.PI }))
    expect(said.muzzle).toEqual(near({ x: 88, y: 46, angle }))
    expect(said["from afar"]).toEqual(near({ x: 88, y: 46, angle }))
  })))

  it("goes on at a scale of 0, with the way it pointed before", () => run(Effect.gen(function*() {
    const said = yield* asking(say => box("Gone", Effect.all([Node2D.place({ x: 10, y: 20, angle: 0.5 }), Draw2D.item({ scale: 0, pivot: { x: 2, y: 0 } })]),
      box("Child", Node2D.place({ x: 5, y: 5, angle: 0.25 }), say("child", Node2D.pose), say("seen", Node2D.toLocal(Vec2.make(1, 1))))))
    expect(said.child).toEqual(near({ x: 10 + 2 * Math.cos(0.5), y: 20 + 2 * Math.sin(0.5), angle: 0.75 }))
    expect(said.seen).toBeUndefined()
  })))

  it("answers a scale that depends on it with where the node is without it", () => run(Effect.gen(function*() {
    const { seen } = yield* showing(box("Deep", Effect.all([
      Node2D.place({ x: 10, y: 40 }), Draw2D.item({ scale: Effect.map(Node2D.pose, ({ y }) => y / 20), pivot: { x: 5, y: 0 } })
    ]), dot("red")))
    expect(seen().red!.matrix).toEqual(Mat3.make(2, 0, 0, 0, 2, 0, 5, 40, 1))
  })))

  it("says where to draw a point of the picture from inside of any scale", () => run(Effect.gen(function*() {
    const target = Vec2.make(70, 80)
    const { seen } = yield* showing(box("Outer", Effect.all([Node2D.place({ x: 50, y: 20, angle: 0.3 }), Draw2D.item({ scale: { x: -2, y: 0.5 } })]),
      box("Turned", Node2D.place({ x: 4, y: 5, angle: 0.7 }),
        Part.add("Beam", { own: Canvas.paint(h => Effect.map(Node2D.toLocal(target), to => h.circle("End", { ...to!, radius: 1, fill: "red" }))) }))))
    const { red } = seen()
    expect(axes(red!).a).not.toBeCloseTo(1)
    expect(at(red!)).toEqual(near(target))
  })))

  it("lets a node turn to a point, with a place that asks where that is", () => run(Effect.gen(function*() {
    const target = Vec2.make(130, 20), mirrored = Draw2D.item({ scale: { x: 1, y: -1 } })
    for (const [turret, gun] of [
      [Effect.void, Effect.void], [Draw2D.item({ scale: { x: -1, y: 1 } }), Effect.void], [Draw2D.item({ scale: { x: 2, y: 0.5 } }), Effect.void],
      // Its own scale comes after its place.
      [Draw2D.item({ scale: { x: 2, y: 0.5 } }), mirrored]
    ] as const) {
      const aim = Node2D.bind(Effect.map(Node2D.toLocal(target), to => to && { x: 10, y: 0, angle: Math.atan2(to.y, to.x - 10) }))
      const { seen } = yield* showing(box("Turret", Effect.all([Node2D.place({ x: 50, y: 50, angle: 0.3 }), turret]),
        box("Gun", Effect.all([aim, gun]), dot("gun"), dot("ahead", { x: 5, y: 0 }))))
      const all = seen(), from = at(all.gun!), way = (to: Vec2.Vec2) => ({ ...Vec2.normalize(Vec2.subtract(to, from)) })
      expect(way(at(all.ahead!))).toEqual(near(way(target)))
    }
  })))

  it("says so in a game too, where nothing has a scale", () => run(Effect.gen(function*() {
    class Turret extends Node.Service<Turret>()("Turret", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.place({ x: 5, y: 0, angle: Math.PI / 2 })
        const target = yield* Node.state<Vec2.Vec2 | undefined>(undefined)
        yield* Node.process(Effect.flatMap(Node2D.toLocal({ x: 15, y: 40 }), target.set))
        return { target: target.get }
      })
    }) {}
    class Tank extends Node.Service<Tank>()("Tank", { make: () => Effect.andThen(Node2D.place({ x: 10, y: 20 }), Turret.add("Turret")) }) {}
    const story = yield* Story.simulate(Node.simulation(Tank))
    story.tick()
    expect(story.read(turret => turret.target)).toEqual(near({ x: 20, y: 0 }))
  })))
})

describe("what a scale does not reach", () => {
  /** A canvas that tells what it is given for particles. */
  const told = Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, ({ draw, ...rest }) =>
    ({ ...rest, draw: { ...draw, quads: (key: string, quads: Draw2D.Quads) => ({ _tag: "Paint", key, quads }) } }))).pipe(Layer.provide(Canvas.layer))
  it("leaves particles in the picture as they are, and lets them be born where it is drawn", () => run(Effect.gen(function*() {
    let scale: number | Vec2.Vec2 = { x: -2, y: 1 }
    let burst!: Effect.Effect<void>
    const { story, paint } = yield* showing(box("Thrower", Effect.all([Node2D.place({ x: 100, y: 50 }), Draw2D.item({ scale: Effect.sync(() => scale) })]),
      Effect.map(Draw2D.Particles.add("Sparks", { capacity: 8, lifetime: [900, 900], speed: [10, 10], size: [4, 4], spread: 0, direction: 0 }), sparks => {
        burst = sparks.burst(1, { x: 10, y: 5 }) as Effect.Effect<void>
      })))
    /** Where the middle of each one is drawn, and how large. */
    const sparks = (nodes = paint(), above: Mat3.Mat3 = Mat3.identity): readonly object[] => nodes.flatMap(node => {
      if (node._tag === "Group") return sparks(node.children, node.transform ? Mat3.multiply(above, node.transform) : above)
      if (!("quads" in node)) return []
      const { count, write } = node.quads as Draw2D.Quads
      return Array.from({ length: count }, (_, i) => {
        const row = { x: 0, y: 0, width: 0, height: 0, tint: 0, alpha: 0, rotation: 0 }
        write(row, i)
        const { x, y } = Mat3.transformPoint(above, Vec2.make(row.x + row.width / 2, row.y + row.height / 2))
        return { x, y, wide: Math.abs(above[0]) * row.width }
      })
    })
    paint()
    yield* burst
    yield* story.tick()
    // Mirrored, so it is born on the left and flies on that way.
    expect(sparks()).toEqual([near({ x: 80, y: 55, wide: 4 })])
    scale = 0
    yield* story.tick()
    expect(sparks()).toEqual([near({ x: 70, y: 55, wide: 4 })])
  }).pipe(Effect.provide(told))))

  it("moves a camera and does not turn it over or change its zoom", () => run(Effect.gen(function*() {
    let camera!: typeof Draw2D.Camera.Service
    const { story, paint } = yield* showing(box("Fighter", Effect.all([Node2D.place({ x: 100, y: 50, angle: 0.2 }), Draw2D.item({ scale: { x: -1, y: 1 } })]),
      box("Ahead", Node2D.place({ x: 30, y: 0, angle: 0.1 }), Effect.map(Draw2D.Camera.add("Camera", { turns: true, zoom: 2 }), made => { camera = made }))))
    paint()
    yield* story.tick()
    paint()
    expect(yield* camera.pose).toMatchObject(near({ x: 100 - 30 * Math.cos(0.2), y: 50 - 30 * Math.sin(0.2), angle: 0.1 }))
    expect((yield* camera.visible).max.x - (yield* camera.visible).min.x).toBeCloseTo(100 * Math.cos(0.1) + 50 * Math.sin(0.1), 6)
  })))

  it("is around a match whose camera looks at where its node is drawn", () => run(Effect.gen(function*() {
    class Car extends Node.Service<Car>()("Car", { make: () => Node2D.place({ x: 50, y: 20 }) }) {}
    class Road extends Node.Service<Road>()("Road", { make: () => Effect.asVoid(Car.add("Car")) }) {}
    class CarView extends Node.Service<CarView>()("CarView", {
      make: (_: Node.Observed<typeof Car>) => Effect.andThen(dot("car"), Draw2D.Camera.add("Camera"))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.item({ scale: 3 })
        yield* Node.follow(Car, CarView, { in: yield* Session.add("Match", Node.simulation(Road)) })
      }) as () => Effect.Effect<void, never, never>
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    yield* story.tick()
    const [car] = dots(story.paint(view) as readonly Canvas.Node[])
    expect(at(car!)).toEqual(near({ x: 100, y: 50 }))
    expect(axes(car!)).toEqual(near({ a: 3, b: 0, c: 0, d: 3 }))
  })))

  it("leaves a layer below it alone, and scales what is in one that says so itself", () => run(Effect.gen(function*() {
    const { seen } = yield* showing(box("Scaled", Draw2D.item({ scale: 3 }),
      box("Hud", Draw2D.layer, dot("red", { x: 5, y: 5 })), box("Large", Effect.all([Draw2D.layer, Draw2D.item({ scale: 2 })]), dot("blue", { x: 5, y: 5 }))))
    const { red, blue } = seen()
    expect([red!.matrix[0], at(red!)]).toEqual([1, { x: 5, y: 5 }])
    expect([blue!.matrix[0], at(blue!)]).toEqual([2, { x: 10, y: 10 }])
  })))
})

describe("a control", () => {
  const block = (name: string, cell: UI.Cell = {}, ...inside: readonly Effect.Effect<unknown, never, any>[]) =>
    box(name, UI.control({ role: "group", label: name, size: { width: 40, height: 20 }, ...cell }), ...inside)
  const rects = (all: readonly UI.Settled[]) => Object.fromEntries(all.filter(({ name }) => name).map(({ name, rect: { x, y, width, height }, seen }) => [name, [x, y, width, height, !!seen]]))

  it("is made larger from its middle, and those beside it stay", () => run(Effect.gen(function*() {
    let scale: number | Vec2.Vec2 = 1
    const { story, view } = yield* showing(box("Row", UI.row({ gap: 10, align: { x: "start", y: "start" } }),
      block("First", { scale: Effect.sync(() => scale) }, dot("red")), block("Second")))
    const all = Effect.map(Effect.suspend(() => story.ui(view).all), rects), second = [50, 0, 40, 20, true]
    expect(yield* all).toMatchObject({ First: [0, 0, 40, 20, true], Second: second })
    scale = { x: 1.5, y: 2 }
    expect(yield* all).toMatchObject({ First: [-10, -10, 60, 40, true], Second: second })
    scale = { x: -1.5, y: 2 }
    expect(yield* all).toMatchObject({ First: [-10, -10, 60, 40, true], Second: second })
    scale = 0
    expect(yield* all).toMatchObject({ First: [20, 10, 0, 0, false], Second: second })
  })))

  it("lies in a scaled node as it is drawn there, also in a list that scrolls", () => run(Effect.gen(function*() {
    const { story, view } = yield* showing(box("Card", Effect.all([Node2D.place({ x: 100, y: 40 }), Draw2D.item({ scale: { x: 0.5, y: 2 } })]),
      box("List", UI.scroll({ label: "Rows", align: { x: "start", y: "start" }, maxHeight: 30, padding: 0 }),
        box("Rows", UI.column({ gap: 0 }), block("One"), block("Two", {}, dot("red"))))))
    const all = rects(yield* story.ui(view).all)
    expect(all.One).toEqual([100, 40, 20, 40, true])
    expect(all.Two).toEqual([100, 80, 20, 40, true])
    const { seen } = (yield* story.ui(view).all).find(({ name }) => name === "Two")!
    expect(seen).toMatchObject({ y: 80, height: 20 })
  })))

  it("begins at the right when it is mirrored or turned round, also when that is not all", () => run(Effect.gen(function*() {
    const heard: number[] = [], start = { x: "start", y: "start" } as const
    const mirrored = Draw2D.item({ scale: { x: -1, y: 1 }, pivot: { x: 80, y: 0 } })
    for (const stands of [
      Effect.void, mirrored, Effect.andThen(Node2D.place({ x: 0, y: 0, angle: 0.05 }), mirrored), Node2D.place({ x: 160, y: 40, angle: Math.PI })
    ]) {
      // Only the left part of the surface shows it, so a press on the middle of what is seen is near one end.
      const { story, view } = yield* showing(box("Part", Draw2D.viewport({ x: 0, y: 0, width: 20, height: 40 }),
        box("Stands", stands, UI.Slider.add("Loud", {
          label: "Loud", align: start, minWidth: 160, maxWidth: 160, value: { get: Effect.succeed(0.5), set: to => Effect.sync(() => void heard.push(to)) }
        }))))
      yield* (yield* story.ui(view).find("slider", "Loud")).tap
    }
    expect(heard).toEqual([expect.closeTo(1 / 142), expect.closeTo(141 / 142), expect.closeTo(1, 1), expect.closeTo(141 / 142)])
  })))
})
