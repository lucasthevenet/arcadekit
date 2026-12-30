/** What is out of view is not asked for, and the picture is the same as if it had been. */
import { Cause, Deferred, Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { Node, Node2D, Node3D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D, type Renderer } from "arcadekit/browser"
import { Asset } from "arcadekit/assets"
import { Bounds2, Mat3, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"

const size = [320, 180] as const
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)

interface Leaf { readonly key: string; readonly says: string; readonly at: Bounds2.Bounds2; readonly within: Bounds2.Bounds2 }
const box = ({ x, y, width, height }: Canvas.Box) => Bounds2.make(
  Vec2.make(Math.min(x, x + width), Math.min(y, y + height)), Vec2.make(Math.max(x, x + width), Math.max(y, y + height))
)
/** Every shape that is drawn, with its box on the surface and the part of it that is shown. */
const leaves = (nodes: readonly Canvas.Node[], matrix: Mat3.Mat3 = Mat3.identity, within = box({ x: 0, y: 0, width: size[0], height: size[1] }), names = "", opacity = 1): readonly Leaf[] =>
  nodes.flatMap(node => {
    const key = `${names}/${node.key}`
    if (node._tag === "Group") {
      const own = node.transform ? Mat3.multiply(matrix, node.transform) : matrix
      // The boxes of this page do not lie over each other.
      return leaves(node.children, own, node.clip ? Bounds2.transform(box(node.clip), own) : within, key, opacity * (node.opacity ?? 1))
    }
    const own = node._tag === "Circle" ? { x: node.x - node.radius, y: node.y - node.radius, width: 2 * node.radius, height: 2 * node.radius }
      : node._tag === "Rect" ? node : undefined
    if (!own) throw new Error(`Expected circles and rectangles, and there is a ${node._tag}`)
    return [{ key, says: JSON.stringify([node, matrix, opacity]), at: Bounds2.transform(box(own), matrix), within }]
  })
const drawn = (story: Story.Local<any>, view: any, at?: Story.PaintOptions) => leaves(story.paint(view, at) as readonly Canvas.Node[])
const last = (leaves: readonly Leaf[]) => leaves.map(({ key }) => key.split("/").at(-1))

describe("a picture of a crowd", () => {
  class Turret extends Node.Service<Turret>()("Turret", {
    make: Effect.fnUntraced(function*() {
      const aim = yield* Node2D.place({ x: 6, y: 0 })
      yield* Node.process(aim.update(pose => ({ ...pose, angle: pose.angle + 0.1 })))
    })
  }) {}
  class Unit extends Node.Service<Unit>()("Unit", {
    make: Effect.fnUntraced(function*({ i }: { readonly i: number }) {
      const place = yield* Node2D.place({ x: (i * 37) % 1200 - 600, y: (i * 61) % 900 - 450, angle: i })
      yield* Turret.add("Turret")
      yield* Node.process(place.update(pose => ({ x: pose.x + Math.cos(i) * 5, y: pose.y + Math.sin(i) * 5, angle: pose.angle + 0.03 })))
      return { i }
    })
  }) {}
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.gen(function*() {
      const units = yield* Node.group("Units", Unit)
      for (let i = 0; i < 80; i++) yield* units.spawn({ i })
      yield* Node.every("100 millis", Effect.gen(function*() {
        const tick = yield* Node.tick
        yield* units.spawn({ i: tick })
      }))
    })
  }) {}
  class TurretView extends Node.Service<TurretView>()("TurretView", {
    make: (_: Node.Observed<typeof Turret>) => Draw2D.Rect.add("Barrel", { x: 0, y: -1, width: 30, height: 2, fill: "black" })
  }) {}
  class UnitView extends Node.Service<UnitView>()("UnitView", {
    make: Effect.fnUntraced(function*({ i }: Node.Observed<typeof Unit>) {
      const pulse = Effect.map(Node.tick, tick => 4 + (tick + i) % 20)
      if (i % 5 === 1) yield* Draw2D.item({ scale: { x: -1.5, y: 0.7 }, pivot: { x: 3, y: 2 } })
      if (i % 5 === 2) yield* Draw2D.item({ opacity: Effect.map(Node.tick, tick => (tick + i) % 10 / 10), scale: Effect.map(pulse, n => n / 10) })
      if (i % 5 === 3) yield* Draw2D.bounds(Bounds2.make(Vec2.make(-40, -40), Vec2.make(40, 40)))
      yield* Draw2D.Rect.add("Hull", { x: 4, y: 3, width: -8, height: -6, fill: "green" })
      yield* Draw2D.Circle.add("Glow", { x: 0, y: 0, radius: i % 2 === 0 ? 8 : pulse, fill: "yellow" })
      yield* Node.follow(Turret, TurretView)
    })
  }) {}
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.fnUntraced(function*({ zoom }: { readonly zoom: number }) {
      const at = yield* Node2D.place({ x: -300, y: -100 })
      yield* Node.process(at.update(pose => ({ x: pose.x + 9, y: pose.y + 3, angle: pose.angle + 0.05 })))
      yield* Draw2D.Camera.add("Camera", { zoom, turns: zoom === 1 })
    })
  }) {}
  const Page = (everything: boolean) => class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Node.simulation(Field))
      const world = (zoom: number) => Effect.gen(function*() {
        if (everything) yield* Draw2D.bounds("everywhere")
        yield* Node.follow(Unit, UnitView, { in: match })
        yield* Eye.add("Eye", { zoom })
      })
      yield* world(1)
      yield* Node.box("Map", Draw2D.viewport({ x: 200, y: 100, width: 100, height: 60 }), world(0.2))
      yield* Node.box("Bar", Draw2D.layer, Draw2D.Rect.add("Fill", { x: 5, y: 5, width: 50, height: 5, fill: "lime" }))
    })
  }) {}

  it("shows the same as one that asks for everything", () => run(Effect.gen(function*() {
    const views = [true, false].map(everything => Browser.surface(Page(everything), { size }))
    const stories = yield* Effect.forEach(views, view => Story.run(view))
    let left = 0, seen = 0
    for (let i = 0; i < 90; i++) {
      const [all, some] = yield* Effect.forEach(stories, (story, k) => Effect.map(story.tick(), () => drawn(story as never, views[k], { alpha: i % 4 / 4 })))
      const known = new Map(some!.map(leaf => [leaf.key, leaf]))
      // The keys are those of two pages whose nodes are made in the same order.
      const visible = all!.filter(({ at, within }) => Bounds2.intersects(at, within))
      for (const { key, says } of visible) expect(known.get(key)?.says).toBe(says)
      expect(some!.map(({ key }) => key)).toEqual(all!.filter(({ key }) => known.has(key)).map(({ key }) => key))
      // Nothing at all is left out of the first one, also not on the map.
      const maps = all!.filter(({ key }) => key.includes("/clip/")).length
      expect(maps).toBe((all!.length - 1) / 2)
      seen += visible.length
      left += all!.length - some!.length
    }
    expect(seen).toBeGreaterThan(1000)
    expect(left).toBeGreaterThan(seen)
  })))
})

/** A node that is `x` to the right, on a page without a camera. */
class Spot extends Node.Service<Spot>()("Spot", {
  make: Effect.fnUntraced(function*({ x, holds }: { readonly x: Node.Reading<number>; readonly holds: Effect.Effect<void, never, any> }) {
    yield* Node2D.bind(Effect.map(x, x => ({ x, y: 50, angle: 0 })))
    yield* holds
  })
}) {}
const dot = (name: string, radius: number | Node.Reading<number> = 1) => Draw2D.Circle.add(name, { x: 0, y: 0, radius, fill: "red" })
/** How often each name was asked for, and the page on which `holds` goes in and out of view. */
const spotted = (holds: (asked: (name: string) => Node.Reading<number>) => Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
  const times: Record<string, number> = {}
  let x = 50
  const asked = (name: string) => Effect.sync(() => {
    times[name] = (times[name] ?? 0) + 1
    return 1
  })
  class Page extends Node.Service<Page>()("Page", {
    make: () => Spot.add("Spot", { x: Effect.sync(() => x), holds: Effect.asVoid(holds(asked)) })
  }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const paint = () => last(drawn(story as never, view))
  return { story, times, paint, move: (to: number) => { x = to; return paint() } }
})

describe("a node out of view", () => {
  it("is drawn once and then not asked again until it is back", () => run(Effect.gen(function*() {
    const { move, times } = yield* spotted(asked => Effect.andThen(
      Draw2D.bounds(Bounds2.make(Vec2.make(-1, -1), Vec2.make(1, 1))),
      Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: Effect.map(asked("fill"), () => "red") })
    ))
    move(500)
    expect(times).toEqual({ fill: 1 })
    for (let i = 0; i < 5; i++) expect(move(500 + i)).toEqual([])
    expect(times).toEqual({ fill: 1 })
    expect(move(320)).toHaveLength(1)
    expect(move(321)).toHaveLength(1)
    expect(move(321.5)).toEqual([])
    expect(times).toEqual({ fill: 3 })
  })))

  it("is as large as what is in it now", () => run(Effect.gen(function*() {
    let radius = 1
    const { move } = yield* spotted(() => dot("Dot", Effect.sync(() => radius)))
    move(500)
    expect(move(500)).toEqual([])
    radius = 200
    expect(move(500)).toHaveLength(1)
  })))

  it("is asked once how large it is and what it looks like", () => run(Effect.gen(function*() {
    let radius = 0, fill = 0
    const { move } = yield* spotted(() => Draw2D.Circle.add("Dot", {
      x: 0, y: 0, radius: Effect.sync(() => { radius++; return 1 }), fill: Effect.sync(() => { fill++; return "red" })
    }))
    expect([move(50), move(51)].map(({ length }) => length)).toEqual([1, 1])
    expect([radius, fill]).toEqual([2, 2])
    move(500)
    move(500)
    expect([radius, fill]).toEqual([4, 4])
  })))

  it("is not asked how large it is while it is hidden", () => run(Effect.gen(function*() {
    let target: { readonly radius: number } | undefined
    const { move } = yield* spotted(() => Node.box("Aim", Draw2D.item({ visible: Effect.sync(() => target !== undefined) }),
      dot("Dot", Effect.sync(() => target!.radius))))
    for (const x of [50, 500, 50]) expect(move(x)).toEqual([])
    target = { radius: 200 }
    expect(move(500)).toHaveLength(1)
    target = { radius: 1 }
    expect([move(50), move(500), move(500)].map(({ length }) => length)).toEqual([1, 0, 0])
  })))

  it.each([true, false])("is drawn once more when what it loads is there, with bounds: %s", bounded => run(Effect.gen(function*() {
    const there = yield* Deferred.make<void>()
    const ref = Asset.from("dot.png", Asset.loader("dot", { decode: () => Effect.as(Deferred.await(there), { width: 2, height: 2 } as HTMLCanvasElement) }))
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        // The node that loads it is not the one that moves.
        const image = yield* Node.load(ref)
        yield* Spot.add("Spot", {
          x: Effect.succeed(500),
          holds: Effect.asVoid(Effect.all([
            bounded ? Draw2D.bounds(Bounds2.make(Vec2.make(-1, -1), Vec2.make(1, 1))) : Effect.void,
            Draw2D.Image.add("Picture", { image, x: -1, y: -1, width: 2, height: 2 }), dot("Dot")
          ]))
        })
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const paint = () => JSON.stringify(story.paint(view)).includes('"width":2')
    expect([paint(), paint()]).toEqual([false, false])
    yield* Deferred.succeed(there, undefined)
    let made = false
    for (let i = 0; i < 400 && !made; i++) {
      yield* Effect.sleep("1 millis")
      made = paint()
    }
    expect([made, paint(), paint()]).toEqual([true, false, false])
  }).pipe(Effect.provide(Asset.layer({ fetch: async () => new Response("1") })))))

  it("reaches as far as it does when it is turned", () => run(Effect.gen(function*() {
    let at = { x: 100, y: -40, angle: 0 }
    class Page extends Node.Service<Page>()("Page", {
      make: () => Node.box("Pole", Node2D.bind(Effect.sync(() => at)), Draw2D.Rect.add("Bar", { x: -50, y: -1, width: 100, height: 2, fill: "red" }))
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const count = (y: number, angle: number) => { at = { x: 100, y, angle }; return drawn(story as never, view).length }
    // It is drawn once in any case.
    count(-40, 0)
    expect([count(-40, 0), count(-40, Math.PI / 2), count(-52, Math.PI / 2)]).toEqual([0, 1, 0])
    expect([count(-36, Math.PI / 4), count(-37, Math.PI / 4)]).toEqual([1, 0])
  })))

  it("is not one that has a place in space", () => run(Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: () => Node.box("Cube", Node3D.place({ x: 900, y: 900, z: 900 }), dot("Dot"))
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    for (let i = 0; i < 3; i++) expect(drawn(story as never, view)).toHaveLength(1)
  })))

  it("is drawn when somebody joins it who is in view", () => run(Effect.gen(function*() {
    const grown = yield* Deferred.make<void>()
    const { story, move } = yield* spotted(() => Effect.gen(function*() {
      yield* dot("Dot")
      const more = yield* Node.group("More", Draw2D.Circle)
      yield* Node.fork(Effect.andThen(Deferred.await(grown), more.spawn({ x: 0, y: 0, radius: 400, fill: "blue" })))
    }))
    move(500)
    expect(move(500)).toEqual([])
    yield* Deferred.succeed(grown, undefined)
    yield* story.tick(2)
    expect(move(500)).toHaveLength(1)
  })))

  it("is always drawn with what has no size, unless it has bounds", () => run(Effect.gen(function*() {
    const text = Draw2D.Text.add("Name", { value: "Slime", x: 0, y: 0, font: "12px serif", fill: "white" })
    let asked = 0
    const paints = (holds: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
      class Page extends Node.Service<Page>()("Page", {
        make: () => Spot.add("Spot", { x: Effect.sync(() => 500), holds: Effect.asVoid(holds) })
      }) {}
      const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
      return [0, 1, 2].map(() => JSON.stringify(story.paint(view)).includes("Slime"))
    })
    expect(yield* paints(text)).toEqual([true, true, true])
    const around = Draw2D.bounds(Bounds2.make(Vec2.make(-10, -10), Vec2.make(90, 10)))
    const hand = Canvas.paint(() => { asked++; return null })
    expect(yield* paints(Effect.all([around, text, hand]))).toEqual([true, false, false])
    expect(asked).toBe(1)
    expect(yield* paints(Effect.all([Draw2D.bounds("everywhere"), dot("Dot"), text]))).toEqual([true, true, true])
  })))

  it("moves by itself below one that is out of view", () => run(Effect.gen(function*() {
    const { move } = yield* spotted(() => Effect.andThen(dot("Near"), Spot.add("Arm", { x: Effect.succeed(-400), holds: Effect.asVoid(dot("Hand")) })))
    move(500)
    expect(move(500)).toHaveLength(1)
    move(100)
    expect(move(100)).toHaveLength(1)
    expect(move(1000)).toHaveLength(0)
  })))
})

describe("a node that wants to know whether it is in view", () => {
  const box = Bounds2.make(Vec2.make(-10, -10), Vec2.make(10, 10))
  /** What a node hears that is at `x` on a page without a camera, and whether it says that it is in view. */
  const watched = (more: (screen: Renderer.OnScreen) => Effect.Effect<unknown, never, any> = () => Effect.void) => Effect.gen(function*() {
    const heard: string[] = []
    let x = 500, screen!: Renderer.OnScreen
    class Page extends Node.Service<Page>()("Page", {
      make: () => Spot.add("Spot", {
        x: Effect.sync(() => x),
        holds: Effect.gen(function*() {
          screen = yield* Draw2D.onScreen(box)
          yield* Node.connect(screen.entered, () => Effect.sync(() => heard.push("entered")))
          yield* Node.connect(screen.left, () => Effect.sync(() => heard.push("left")))
          yield* more(screen)
        })
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const now = () => Effect.runSync(screen.now)
    return { heard, story, now, move: (to: number) => { x = to; story.paint(view); return now() } }
  })

  it("knows it after a frame, and hears it at the next tick", () => run(Effect.gen(function*() {
    const { heard, story, now, move } = yield* watched()
    expect(now()).toBe(false)
    expect([500, 335, 329, 100, -9, -11].map(move)).toEqual([false, false, true, true, true, false])
    yield* story.tick()
    // It came and went between two ticks.
    expect(heard).toEqual([])
    move(100)
    expect(heard).toEqual([])
    yield* story.tick(3)
    expect(heard).toEqual(["entered"])
    move(400)
    yield* story.tick(3)
    expect(heard).toEqual(["entered", "left"])
  })))

  it("can rest until it is seen", () => run(Effect.gen(function*() {
    let ticks = 0
    const { heard, story, move } = yield* watched(screen => Effect.andThen(
      Node.active(screen.now), Node.process(Effect.sync(() => { ticks++ }))
    ))
    yield* story.tick(5)
    expect(ticks).toBe(0)
    move(100)
    yield* story.tick(5)
    expect(ticks).toBeGreaterThan(3)
    const before = ticks
    move(500)
    yield* story.tick(5)
    expect(ticks - before).toBeLessThan(2)
    expect(heard).toEqual(["entered", "left"])
  })))

  it("goes by the picture that it is in", () => run(Effect.gen(function*() {
    const screens: Renderer.OnScreen[] = []
    const watch = (x: number) => Spot.add(`At ${x}`, { x: Effect.succeed(x), holds: Effect.map(Draw2D.onScreen(box), screen => { screens.push(screen) }) })
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.all([
        watch(200), Node.box("Map", Draw2D.viewport({ x: 0, y: 0, width: 100, height: 60 }), Effect.all([watch(50), watch(200)]))
      ])
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    story.paint(view)
    expect(screens.map(({ now }) => Effect.runSync(now))).toEqual([true, true, false])
  })))

  it("is not one of a game", () => run(Effect.gen(function*() {
    class Game extends Node.Service<Game>()("Game", { make: () => Effect.asVoid(Draw2D.onScreen(box) as Effect.Effect<unknown>) }) {}
    class Page extends Node.Service<Page>()("Page", { make: () => Session.add("Match", Node.simulation(Game)) }) {}
    const exit = yield* Effect.exit(Story.run(Browser.surface(Page, { size })))
    expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("TypeError")
  })))
})
