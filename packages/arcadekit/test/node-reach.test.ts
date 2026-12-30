/** What `Draw2D.reach` leaves out: nothing that anybody could see or hear. */
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Mat3, Vec2 } from "arcadekit/math"
import { Particles, Particles3D } from "arcadekit/particles"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

const run = <A>(test: Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<A>)
const size = [200, 100] as const

/** Everything that is painted, as four corners on the surface with its look, and whether some of it is on the surface. */
interface Mark { readonly name: string; readonly look: unknown; readonly corners: readonly number[]; readonly seen: boolean }
function marks(nodes: readonly Canvas.Node[], above: Mat3.Mat3 = Mat3.identity, opacity = 1): readonly Mark[] {
  const mark = (name: string, look: unknown, m: Mat3.Mat3, x: number, y: number, width: number, height: number): Mark => {
    const all = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([x, y]) => Mat3.transformPoint(m, Vec2.make(x!, y!)))
    const xs = all.map(p => p.x), ys = all.map(p => p.y)
    return {
      name, look, corners: all.flatMap(p => [p.x, p.y].map(n => Math.round(n * 1e6) / 1e6 + 0)),
      seen: Math.max(...xs) > 0 && Math.max(...ys) > 0 && Math.min(...xs) < size[0] && Math.min(...ys) < size[1]
    }
  }
  return nodes.flatMap(node => {
    switch (node._tag) {
      case "Group": return marks(node.children, node.transform ? Mat3.multiply(above, node.transform) : above, opacity * (node.opacity ?? 1))
      case "Rect": return [mark(node.key, [node.fill, opacity], above, node.x, node.y, node.width, node.height)]
      case "Sprite": return [mark(node.key, [node.region, opacity], above, node.x, node.y, node.width, node.height)]
      case "Paint": {
        const made: Mark[] = []
        let now = above
        const ctx = {
          globalAlpha: opacity, fillStyle: "",
          getTransform: () => ({ a: above[0], b: above[1], c: above[3], d: above[4], e: above[6], f: above[7] }),
          setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => { now = Mat3.make(a, b, 0, c, d, 0, e, f, 1) },
          fillRect(x: number, y: number, width: number, height: number) {
            made.push(mark(node.key, [ctx.fillStyle, Math.round(ctx.globalAlpha * 1e6)], now, x, y, width, height))
          }
        }
        node.paint(ctx as never)
        return made
      }
      default: throw new Error(node._tag)
    }
  })
}
const sorted = (marks: readonly Mark[]) => marks.map(mark => JSON.stringify(mark)).sort()
const image = {} as CanvasImageSource
const Body = Animation.sprites({
  sheet: Animation.sheet({ width: 16, height: 16, columns: 8, rows: 2 }), initial: "Walk", clips: {
    Walk: { frames: [0, 1, 2, 3], ticks: 5, markers: { Step: 6 } },
    Strike: { frames: [4, 5, 6], ticks: 4, blend: 3, next: "Rest" },
    Rest: { frames: [7, 8], ticks: 9, next: "Walk" }
  }
})

/** Walks around a square that is much larger than the picture, and strikes now and then. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ nth }: { readonly nth: number }) {
    const at = (tick: number) => ({ x: 400 * Math.cos(nth + tick / 90), y: 300 * Math.sin(nth * 2 + tick / 70), angle: tick / 50 })
    const place = yield* Node2D.place(at(0)), struck = yield* Node.signal()
    yield* Node.process(Effect.gen(function*() {
      const tick = yield* Node.tick
      yield* place.set(at(tick))
      if ((tick + nth * 7) % 45 === 0) yield* struck.emit()
    }))
    return { struck }
  })
}) {}
class Field extends Node.Service<Field>()("Field", {
  make: Effect.gen(function*() {
    const all = yield* Node.group("Walkers", Walker)
    for (let nth = 0; nth < 12; nth++) yield* all.spawn({ nth })
  })
}) {}

/**
 * The same page three times. Nothing is left out where a prop is bound, because a size is not certain then. With plain
 * numbers the shapes are left out by themselves, and with a reach the particles rest too.
 */
const twin = (how: "all" | "plain" | "reach", flows = 0) => Effect.gen(function*() {
  let steps = 0, asked = 0
  class WalkerView extends Node.Service<WalkerView>()("WalkerView", {
    make: Effect.fnUntraced(function*(walker: Node.Observed<typeof Walker>) {
      const x = how === "all" ? Effect.succeed(-8) : -8
      if (how === "reach") yield* Draw2D.reach(16)
      yield* Draw2D.item({ scale: { x: -1, y: 1.5 } })
      yield* Node.box("Slow", Node.timeScale(0.5), Effect.gen(function*() {
        const body = yield* Animation.add("Body", Body)
        yield* Draw2D.AnimatedSprite.add("Sprite", {
          image, x, y: -8, width: 16, height: 16, pose: Effect.map(body.pose, pose => (asked++, pose))
        })
        yield* Draw2D.Rect.add("Bar", { x, y: 7, width: 12, height: 2, fill: Effect.map(body.clip, String) })
        yield* Node.connect(walker.struck, () => body.play("Strike"))
      }))
      const loud = yield* Animation.add("Loud", Body)
      yield* Node.connect(loud.markers.Step, () => Effect.sync(() => { steps++ }))
      const dust = yield* Draw2D.Particles.add("Dust", { rate: flows, capacity: 60, lifetime: [20, 60], speed: [1, 3], drag: 0.02, spin: [0, 1], size: [4, 1] })
      yield* Node.connect(walker.struck, () => dust.burst(8))
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Node.simulation(Field))
      yield* Node.follow(Walker, WalkerView, { in: match })
      // It comes after what it looks at, and jumps.
      yield* Node.box("Eye", Node2D.bind(Effect.map(Node.tick, tick => ({ x: 250 * Math.sin(tick / 40), y: tick % 200 < 100 ? 0 : 200 }))),
        Draw2D.Camera.add("Camera", { zoom: 1.3 }))
    })
  }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  return { story, paint: (alpha: number) => {
    // Without a size all is seen, so nothing of the one to compare with ever rests.
    if (how === "all") story.paint(view, { alpha, size: [0, 0] })
    return marks(story.paint(view, { alpha }) as readonly Canvas.Node[])
  }, count: () => ({ steps, asked }) }
})

describe("how far a node reaches", () => {
  it.each(["plain", "reach"] as const)("changes nothing that is seen or heard, and asks for much less: %s", how => run(Effect.gen(function*() {
    const all = yield* twin("all", 0.3), some = yield* twin(how, 0.3)
    let seen = 0, drawn = 0, whole = 0
    for (let frame = 0; frame < 500; frame++) {
      // Some frames come late, and some come twice.
      const ticks = frame % 7 === 0 ? 3 : frame % 5 === 0 ? 0 : 1, alpha = (frame % 4) / 4
      if (ticks > 0) for (const { story } of [all, some]) yield* story.tick(ticks)
      const a = all.paint(alpha), b = some.paint(alpha), inA = a.filter(it => it.seen)
      // Particles that rested may lie in another order over each other.
      expect(sorted(b.filter(it => it.seen))).toEqual(sorted(inA))
      seen += inA.length
      drawn += b.length
      whole += a.length
    }
    expect(seen).toBeGreaterThan(500)
    expect(drawn).toBeLessThan(whole)
    expect(some.count().steps).toBe(all.count().steps)
    expect(some.count().asked).toBeLessThan(all.count().asked / 2)
  })), 60_000)

  const still = (radius: number, make: Effect.Effect<unknown, never, any>, extra: Effect.Effect<unknown, never, any> = Effect.void) => Effect.gen(function*() {
    let x = 0
    class Thing extends Node.Service<Thing>()("Thing", {
      make: Effect.gen(function*() {
        yield* Node2D.bind(Effect.sync(() => ({ x, y: 50 })))
        const inView = yield* Draw2D.reach(radius)
        const made = (yield* make) as Record<string, never>
        return { ...made, inView }
      }) as Effect.Effect<Record<string, any>, never, Node.Making>
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.andThen(extra, Thing.add("Thing")) as Effect.Effect<any, never, Node.Making>
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    return {
      story, to: (at: number) => { x = at },
      paint: (alpha = 1) => marks(story.paint(view, { alpha }) as readonly Canvas.Node[]),
      ask: (what: (thing: any) => unknown) => story.look(Thing, what as never) as Effect.Effect<any>
    }
  })
  const rect = Draw2D.Rect.add("Rect", { x: -5, y: -5, width: 10, height: 10, fill: "red" })
  const smoke = { capacity: 200, rate: 1, lifetime: [30, 30], speed: [1, 1], direction: 0, spread: 0, size: [2, 2] } as const

  it("is right in the first picture, after a jump, without a camera and to the pixel", () => run(Effect.gen(function*() {
    const { story, to, paint, ask } = yield* still(5, rect)
    to(-6)
    expect(yield* ask(thing => thing.inView)).toBe(true)
    expect(paint()).toEqual([])
    expect(yield* ask(thing => thing.inView)).toBe(false)
    to(-4)
    expect(paint().length).toBe(1)
    expect(yield* ask(thing => thing.inView)).toBe(true)
    to(500)
    yield* story.tick(3)
    // It goes by the last picture.
    expect(yield* ask(thing => thing.inView)).toBe(true)
    expect(paint()).toEqual([])
  })))

  it("keeps smoke until that has left as well, and has it there when the node comes back", () => run(Effect.gen(function*() {
    const { story, to, paint, ask } = yield* still(5, Effect.gen(function*() {
      yield* rect
      const { count } = yield* Draw2D.Particles.add("Smoke", smoke)
      return { count }
    }))
    to(100)
    yield* story.tick(40)
    const steady = paint().length
    expect(steady).toBe(1 + 30)
    // The node leaves on the right, further than its smoke goes, and what it left behind goes on until it is over.
    to(240)
    yield* story.tick()
    expect(paint().length).toBe(29 + 1)
    for (let i = 0; i < 10; i++) {
      yield* story.tick()
      paint()
    }
    expect(paint().filter(it => it.seen).length).toBe(19)
    for (let i = 0; i < 40; i++) {
      yield* story.tick()
      paint()
    }
    expect(paint()).toEqual([])
    yield* story.tick(1000)
    to(100)
    // It was not here yet when the smoke that there is was born, so that is still where the node came from.
    expect(paint().filter(it => it.seen).length).toBe(1)
    yield* story.tick(30)
    const back = paint()
    expect(back.length).toBe(steady)
    // The oldest is as far away as it always was.
    expect(Math.max(...back.map(it => it.corners[2]!))).toBeCloseTo(100 + 29 + 1, 5)
    expect(yield* ask(thing => thing.count)).toBe(30)
  })))

  it("asks once for an emitter that is still empty and out of view, so what is wrong with it shows at once", () => run(Effect.gen(function*() {
    let asked = 0
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Draw2D.Camera.add("Camera", {})
        yield* Node2D.place({ x: 9000, y: 0 })
        yield* Draw2D.Particles.add("Smoke", { capacity: 9, lifetime: [5, 9], speed: [0, 1], size: [1, 1], visible: Effect.sync(() => ++asked > 0) })
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    for (let i = 0; i < 5; i++) {
      story.paint(view)
      yield* story.tick(1)
    }
    expect(asked).toBe(1)
  })))

  it("lets a dead node go after its last smoke, when nobody sees that", () => run(Effect.gen(function*() {
    let drained = false
    const { story, to, paint } = yield* still(5, Effect.gen(function*() {
      const { burst, drain } = yield* Draw2D.Particles.add("Smoke", { ...smoke, rate: 0 })
      yield* Node.after("0.1 seconds", Effect.andThen(burst(5), Node.fork(Effect.andThen(drain, Effect.sync(() => { drained = true })))))
    }))
    to(900)
    paint()
    yield* story.tick(10)
    paint()
    expect(drained).toBe(false)
    yield* story.tick(40)
    yield* Effect.yieldNow
    expect(drained).toBe(true)
  })))

  it("goes on with a layer, a camera and what a node does itself", () => run(Effect.gen(function*() {
    let ran = 0
    class Hud extends Node.Service<Hud>()("Hud", {
      make: () => Effect.andThen(Draw2D.layer, Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 10, height: 2, fill: "lime" }))
    }) {}
    const { story, to, paint } = yield* still(5, Effect.gen(function*() {
      yield* rect
      yield* Hud.add("Hud")
      yield* Node.process(Effect.sync(() => { ran++ }))
    }))
    to(900)
    expect(paint().map(it => it.look)).toEqual([["lime", 1]])
    yield* story.tick(5)
    expect(ran).toBe(5)
  })))

  it("still looks through a camera below a node that nobody sees", () => run(Effect.gen(function*() {
    const { to, paint } = yield* still(5, Effect.gen(function*() {
      yield* rect
      yield* Node.box("Eye", Node2D.bind(Effect.succeed({ x: -900, y: 0 })), Draw2D.Camera.add("Camera", {}))
    }), Node.box("Post", Node2D.bind(Effect.succeed({ x: 0, y: 50 })), Draw2D.Rect.add("Post", { x: -1, y: -1, width: 2, height: 2, fill: "blue" })))
    to(900)
    // The camera is at 0, 50, which is the middle of the surface.
    expect(paint().map(({ look, corners }) => [look, corners.slice(0, 2)])).toEqual([[["blue", 1], [99, 49]]])
  })))

  it("goes by the picture that a node is in, and by its scale", () => run(Effect.gen(function*() {
    const { to, paint } = yield* still(5, Effect.all([Draw2D.item({ scale: { x: -3, y: 1 } }), rect]), Effect.andThen(Draw2D.viewport({ x: 100, y: 0, width: 100, height: 100 }), Effect.void))
    // Below a viewport the part begins at 0, and three times as large it reaches 15.
    to(-14)
    expect(paint().length).toBe(1)
    to(-16)
    expect(paint().length).toBe(0)
    to(114)
    expect(paint().length).toBe(1)
    to(116)
    expect(paint().length).toBe(0)
  })))

  it("is in view on any of two surfaces, and plays the right clip however long nobody looked", () => run(Effect.gen(function*() {
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 250, y: 50 })
        const inView = yield* Draw2D.reach(8)
        const body = yield* Animation.add("Body", Body)
        yield* Draw2D.AnimatedSprite.add("Sprite", { image, x: -8, y: -8, width: 16, height: 16, pose: body.pose })
        return { inView, clip: body.clip, strike: body.play("Strike") }
      })
    }) {}
    const small = Browser.surface(Page, { size: [200, 100] }), large = Browser.surface(Page, { size: [300, 100] })
    const story = yield* Story.run(small)
    for (const order of [[small, large], [large, small]]) {
      yield* story.tick()
      for (const view of order) story.paint(view)
      expect(yield* story.read(page => page.inView)).toBe(true)
    }
    yield* story.tick()
    story.paint(small)
    expect(yield* story.read(page => page.inView)).toBe(false)
    // 12 ticks of Strike, 18 of Rest, and then it walks.
    yield* story.click(Page, page => page.strike)
    yield* story.tick(11)
    expect(yield* story.read(page => page.clip)).toBe("Strike")
    yield* story.tick(18)
    expect(yield* story.read(page => page.clip)).toBe("Rest")
    yield* story.tick(1)
    expect(yield* story.read(page => page.clip)).toBe("Walk")
    yield* story.click(Page, page => page.strike)
    yield* story.tick(1000)
    expect(yield* story.read(page => page.clip)).toBe("Walk")
  })))

  it.each([[1.5, () => 1], [0.7, () => 1], [1, () => 0.3], [1, (tick: number) => [1, 0.3, 0, 2, 0.5][Math.floor(tick / 37) % 5]!]] as const)(
    "has clips that follow each other where they would be, at speed %s and any pace", (speed, pace) => run(Effect.gen(function*() {
      const Pair = Animation.sprites({
        sheet: Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 }), initial: "A",
        clips: { A: { frames: [0, 1], ticks: 5, next: "B" }, B: { frames: [2, 3], ticks: 5, blend: 3, next: "A" } }
      })
      class Page extends Node.Service<Page>()("Page", {
        make: Effect.gen(function*() {
          yield* Node.timeScale(Effect.map(Node.tick, pace))
          // A page without a picture has nothing to go by, and lets nothing rest.
          yield* Draw2D.Rect.add("Mark", { x: 0, y: 0, width: 1, height: 1, fill: "red" })
          const [awake, rested] = [yield* Animation.add("Awake", Pair, { speed: () => speed }), yield* Animation.add("Rested", Pair, { speed: () => speed })]
          // Who listens keeps it awake.
          yield* Node.connect(awake.ended, () => Effect.void)
          return { both: Effect.all([awake.pose, rested.pose]) }
        })
      }) {}
      const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
      for (const ticks of [3, 40, 200, 59, 61, 700, 1]) {
        // It rests from the first picture on in which nobody has asked for it.
        yield* story.tick(1)
        story.paint(view)
        yield* story.tick(ticks)
        const [awake, rested] = yield* story.read(page => page.both)
        expect(rested, `after ${ticks}`).toEqual(awake)
      }
    })))

  it("goes by where a list has scrolled to, though not by what the list cuts off", () => run(Effect.gen(function*() {
    const asked = new Set<number>()
    class Page extends Node.Service<Page>()("Page", {
      make: () => UI.Scroll.add("List", { label: "List", padding: 0, maxHeight: 60 }, UI.Column.add("Rows", { gap: 0 }, Effect.forEach([...Array(20).keys()], i =>
        Node.box(`Row ${i}`, Effect.all([UI.stack({ minHeight: 30, maxHeight: 30, padding: 0 }), Draw2D.reach(5)]),
          Draw2D.Rect.add("Mark", { x: 0, y: 0, width: 1, height: 1, fill: Effect.sync(() => (asked.add(i), "red")) })), { discard: true })) as Effect.Effect<any, never, Node.Making>)
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(UI.DefaultKeys))), ui = story.ui(view)
    const drawn = () => {
      asked.clear()
      story.paint(view)
      return [...asked]
    }
    const top = drawn()
    expect(top[0]).toBe(0)
    expect(top.length).toBeLessThan(6)
    yield* (yield* ui.find("group", "List")).wheel({ y: 300 })
    const later = drawn()
    expect(later[0]).toBeGreaterThan(7)
    expect(later.length).toBeLessThan(6)
  })))

  it("rests while it is hidden or its time stands still, and is right after that", () => run(Effect.gen(function*() {
    let visible = true, pace = 1
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 50, y: 50 })
        const inView = yield* Draw2D.reach(8)
        yield* Draw2D.item({ visible: Effect.sync(() => visible) })
        yield* Node.timeScale(Effect.sync(() => pace))
        const body = yield* Animation.add("Body", Body)
        const { burst, count } = yield* Draw2D.Particles.add("Smoke", { ...smoke, rate: 0 })
        yield* Draw2D.AnimatedSprite.add("Sprite", { image, x: -8, y: -8, width: 16, height: 16, pose: body.pose })
        return { clip: body.clip, strike: body.play("Strike"), burst: burst(4), count, inView }
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const paint = () => marks(story.paint(view) as readonly Canvas.Node[])
    yield* story.tick()
    expect(paint().length).toBe(1)
    visible = false
    yield* story.tick()
    expect(paint()).toEqual([])
    expect(yield* story.read(page => page.inView)).toBe(false)
    yield* story.click(Page, page => page.strike)
    yield* story.click(Page, page => page.burst)
    yield* story.tick(5)
    visible = true
    expect(paint().length).toBe(5)
    expect(yield* story.read(page => page.clip)).toBe("Strike")
    // Nothing goes on while time stands still, seen or not. A burst waits for it.
    pace = 0
    yield* story.click(Page, page => page.burst)
    visible = false
    for (let i = 0; i < 100; i++) {
      yield* story.tick()
      paint()
    }
    visible = true
    expect(yield* story.read(page => page.clip)).toBe("Strike")
    expect(paint().length).toBe(5)
    pace = 1
    yield* story.tick()
    expect(paint().length).toBe(9)
  })))

  it("refuses a reach that says nothing, and a game", () => run(Effect.gen(function*() {
    expect(() => Draw2D.reach(NaN)).toThrow("Invalid reach NaN")
    expect(() => Draw2D.reach(-1)).toThrow("Invalid reach -1")
    // Without the types, that is. They refuse it, which the contract next to this says.
    class InGame extends Node.Service<InGame>()("InGame", { make: () => Draw2D.reach(4) as unknown as Effect.Effect<void> }) {}
    const inGame = yield* Effect.exit(Effect.suspend(() => Story.simulate(Node.simulation(InGame))))
    expect(String(inGame)).toContain("only a page can do this")
  })))

  it("rests through corrections of a match in a room, and is where one is that never rested", () => run(Effect.gen(function*() {
    const Pad = Input.actions("Race", { Dash: Input.button() })
    class Car extends Node.Service<Car>()("Car", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 0 }), dashed = yield* Node.signal()
        yield* Node.connect(Input.pressed(Pad.Dash), () => Effect.andThen(place.update(at => ({ ...at, x: at.x + 6 })), dashed.emit()))
        return { dashed }
      })
    }) {}
    class Track extends Node.Service<Track>()("Track", { make: Effect.asVoid(Player.each("Cars", Car)) }) {}
    const Game = Node.simulation(Track, { input: [Pad] })
    interface Asked { readonly inView: Node.Reading<boolean>; readonly pose: Node.Reading<unknown>; readonly count: Node.Reading<number> }
    /** The followers of each page, in the order they were made. */
    const made = { here: { Rests: [] as Asked[], Twin: [] as Asked[] }, there: { Rests: [] as Asked[], Twin: [] as Asked[] } }
    let eye = 0, who: keyof typeof made = "here"
    const views = <const K extends "Rests" | "Twin">(name: K, rests: boolean) => {
      class CarView extends Node.Service<CarView>()(name, {
        make: Effect.fnUntraced(function*(car: Node.Observed<typeof Car>) {
          const inView = rests ? yield* Draw2D.reach(5) : Effect.succeed(true)
          const body = yield* Animation.add("Body", Body)
          const dust = yield* Draw2D.Particles.add("Dust", { ...smoke, rate: 0 })
          yield* Node.connect(car.dashed, () => Effect.andThen(body.play("Strike"), dust.burst(3)))
          made[who][name].push({ inView, pose: body.pose, count: dust.count })
        })
      }) {}
      return CarView
    }
    const Rests = views("Rests", true), Twin = views("Twin", false)
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Game, { at: Session.room("race") })
        yield* Node.follow(Car, Rests, { in: match })
        yield* Node.follow(Car, Twin, { in: match })
        yield* Node.box("Eye", Node2D.bind(Effect.sync(() => ({ x: eye, y: 0 }))), Draw2D.Camera.add("Camera", {}))
        return { progress: match.progress }
      })
    }) {}
    const view = Browser.surface(Page, { size }), room = yield* Room.open(Game, { name: "race" }), links: TestNetwork.Link[] = []
    const connect = () => Effect.gen(function*() {
      const link = yield* TestNetwork.pair({ latency: 4 })
      links.push(link)
      yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
      return link.client
    })
    const open = Story.run(view).pipe(
      Effect.provide(Input.layer(Input.bind(Pad, { Dash: [Input.key("Space")] }))), Effect.provideService(Session.Transport, { connect })
    )
    const here = yield* open, there = yield* open
    let rested = 0, compared = 0
    for (let tick = 0; tick < 400; tick++) {
      eye = tick % 90 < 60 ? 9000 : 0
      if (tick % 23 === 0) yield* there.press(0, Pad.Dash)
      if (tick % 37 === 0) yield* here.press(0, Pad.Dash)
      for (const [name, story] of [["here", here], ["there", there]] as const) {
        who = name
        yield* story.tick()
      }
      for (const link of links) link.advance()
      yield* Effect.yieldNow
      yield* room.advance
      yield* Effect.yieldNow
      here.paint(view)
      const { Rests: some, Twin: all } = made.here
      expect(some.length).toBe(all.length)
      if (some.length === 2 && !(yield* here.read(() => some[1]!.inView))) rested++
      // Asking brings it up to date, so it is asked now and then only.
      if (tick % 17 !== 0) continue
      for (const [i, one] of some.entries()) {
        expect(yield* here.read(() => one.pose), `tick ${tick}`).toEqual(yield* here.read(() => all[i]!.pose))
        expect(yield* here.read(() => one.count), `tick ${tick}`).toBe(yield* here.read(() => all[i]!.count))
        compared++
      }
    }
    expect((Option.getOrThrow(yield* here.read(page => page.progress))).rollbacks).toBeGreaterThan(5)
    expect(rested).toBeGreaterThan(200)
    expect(compared).toBeGreaterThan(30)
  })), 60_000)

  const ways: Readonly<Record<string, (t: number) => Node2D.At>> = {
    stood: () => ({ x: 900, y: 50 }),
    line: t => ({ x: 900 - t * 6, y: 50 }),
    corner: t => t < 140 ? { x: 100, y: 900 - t * 6 } : { x: 100 + (t - 140) * 6, y: 60, angle: 1 },
    circle: t => ({ x: 300 + 260 * Math.cos(t / 25), y: 50 + 260 * Math.sin(t / 25), angle: t / 25 }),
    jump: t => t % 60 < 45 ? { x: -900, y: 0 } : { x: 20 + t % 60, y: 60 },
    gone: t => t % 100 < 50 ? { x: 100 + t % 50, y: 60 } : { x: 100, y: 5000 },
    // A camera cuts to what it has left behind, and not to it.
    trail: t => ({ x: t * 6, y: 50 })
  }
  it.each(Object.keys(ways))("lets steady smoke rest without a reach, and it lies where it was left: %s", name => run(Effect.gen(function*() {
    /** `asked` binds the rate, and then it has to be asked for in each tick. */
    const page = (asked: boolean) => Effect.gen(function*() {
      class Thing extends Node.Service<Thing>()("Thing", {
        make: Effect.gen(function*() {
          yield* Node2D.bind(Effect.map(Node.tick, tick => ways[name]!(tick)))
          const rate = asked ? Effect.map(Node.tick, tick => tick % 40 < 30 ? 1.7 : 0) : 0.7
          yield* Draw2D.Particles.add("Smoke", { capacity: 200, rate, lifetime: [10, 40], speed: [0.2, 1], direction: 0, spread: 1, size: [3, 6], drag: 0.02 })
          if (name === "trail") yield* Node.box("Eye",
            Node2D.bind(Effect.map(Node.tick, tick => ({ x: tick % 50 < 35 ? -9000 : -200, y: 0 }))), Draw2D.Camera.add("Camera", {}))
        })
      }) {}
      const view = Browser.surface(Thing, { size }), story = yield* Story.run(view)
      return { story, paint: (alpha: number, all: boolean) => {
        // Without a size all is seen, so nothing of the one to compare with ever rests.
        if (all) story.paint(view, { alpha, size: [0, 0] })
        return marks(story.paint(view, { alpha }) as readonly Canvas.Node[])
      } }
    })
    for (const asked of [false, true]) {
      const all = yield* page(asked), some = yield* page(asked)
      let seen = 0, empty = 0
      for (let tick = 0; tick < 320; tick++) {
        for (const { story } of [all, some]) yield* story.tick()
        const alpha = tick % 3 / 3 + 0.1, a = all.paint(alpha, true).filter(it => it.seen), b = some.paint(alpha, false)
        expect(sorted(b.filter(it => it.seen)), `tick ${tick}`).toEqual(sorted(a))
        seen += a.length
        if (b.length === 0) empty++
      }
      if (name === "stood") expect(seen).toBe(0)
      else expect(seen).toBeGreaterThan(150)
      // It really was left out for a while.
      if (name !== "circle") expect(empty).toBeGreaterThan(40)
    }
  })), 60_000)

  it("wakes particles up with the same result as one step in each tick", () => {
    // A line, a corner, a circle and a jump.
    const way = (t: number) => t < 20 ? { x: t * 3, y: 0, angle: 0 } : t < 40 ? { x: 60, y: (t - 20) * 3, angle: 1 }
      : t < 90 ? { x: 60 * Math.cos(t / 9), y: 60 * Math.sin(t / 9), angle: t / 9 } : { x: 900 - t, y: 7, angle: 0 }
    let compared = 0
    for (const drag of [0, 0.05, 1]) for (const rate of [0, 0.3, 1, 2.7]) for (const capacity of [12, 400]) for (const ticks of [1, 2, 9, 29, 31, 200]) {
      const config = {
        capacity, seed: 5, lifetime: [4, 30], speed: [0.5, 2], drag, gravity: { x: 0.01, y: 0.1 }, spin: [-1, 1], size: [3, 1], colors: [1, 2, 3]
      } as const
      const one = Particles.make(config), all = Particles.make(config)
      for (const it of [one, all]) {
        it.burst(way(0), 7)
        for (let i = 0; i < 5; i++) it.step(way(i), rate)
      }
      for (let i = 0; i < ticks; i++) {
        // It is nowhere for a while.
        const at = i > 4 && i < 7 ? undefined : way(5 + i)
        one.step(at, rate)
        all.rest(() => at, rate)
      }
      expect(all.slept).toBe(ticks)
      all.wake()
      if (ticks >= 30 && one.dropped > 0) {
        // Which ones a full emitter drops depends on how it began, and that is forgotten here.
        expect(Math.abs(all.count - one.count)).toBeLessThan(3)
        continue
      }
      const rows = (it: typeof one, alpha: number) => [...Array(it.count).keys()].sort((a, b) => it.id(a) - it.id(b)).map(i => {
        const row = { x: 0, y: 0, width: 0, height: 0, rotation: 0, alpha: 0, tint: 0 }
        it.write(row, i, alpha)
        return [it.id(i), ...Object.values(row)]
      })
      // It goes on in the same way too.
      for (let more = 0; more < 3; more++) {
        for (const alpha of [0.25, 1]) {
          const a = rows(one, alpha), b = rows(all, alpha)
          expect(b.length).toBe(a.length)
          for (const [i, row] of a.entries()) for (const [k, n] of row.entries()) expect(b[i]![k]).toBeCloseTo(n, 8)
          compared += a.length
        }
        for (const it of [one, all]) it.step(way(ticks + more), rate)
      }
    }
    expect(compared).toBeGreaterThan(1000)
    const config = { capacity: 90, seed: 2, lifetime: [20, 30], speed: [1, 2], gravity: { x: 0, y: -0.1, z: 0 }, size: [1, 1] } as const
    const [ball, twin] = [Particles3D.make(config), Particles3D.make(config)]
    for (let i = 0; i < 500; i++) {
      ball.rest(() => ({ x: i, y: 0, z: -i }), 0.7)
      twin.step({ x: i, y: 0, z: -i }, 0.7)
    }
    ball.wake()
    const seen = (it: typeof ball) => [...Array(it.count).keys()].sort((a, b) => it.id(a) - it.id(b)).map(i => {
      const out = { x: 0, y: 0, z: 0, size: 0, rotation: 0, tint: 0, alpha: 0 }
      it.write(out, i, 0.5)
      return Object.values(out).map(n => Math.round(n * 1e6))
    })
    expect(ball.count).toBeGreaterThan(10)
    expect(seen(ball)).toEqual(seen(twin))
  })

  it("leaves out by itself only what is certain, and rests what no picture asks for", () => run(Effect.gen(function*() {
    let x = 0, steps = 0, follows = 0, stretch = 1
    class Thing extends Node.Service<Thing>()("Thing", {
      make: Effect.gen(function*() {
        yield* Node2D.bind(Effect.sync(() => ({ x, y: 50 })))
        yield* Draw2D.item({ scale: Effect.sync(() => stretch) })
        const own = yield* Animation.add("Own", Body, { speed: () => (steps++, 1) })
        yield* Draw2D.AnimatedSprite.add("Sprite", { image, pose: own.pose, x: -8, y: -8, width: 16, height: 16 })
        yield* Draw2D.Rect.add("Fixed", { x: 20, y: 0, width: 10, height: 10, fill: Effect.succeed("red") })
        yield* Draw2D.Rect.add("Bound", { x: 0, y: 0, width: Effect.succeed(1), height: 1, fill: "blue" })
        // Nobody can say later how fast this one went, so it goes on.
        const gait = yield* Animation.add("Gait", Body, { speed: () => Effect.sync(() => (follows++, 1)) })
        yield* Draw2D.AnimatedSprite.add("Legs", { image, pose: gait.pose, x: -8, y: -8, width: 16, height: 16 })
        return { clip: own.clip }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(Thing.add("Thing")) }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const paint = (at: Story.PaintOptions = {}) => marks(story.paint(view, at) as readonly Canvas.Node[]).length
    expect(paint()).toBe(4)
    x = 240
    expect(paint()).toBe(1)
    // Twice as large it reaches back into the picture on no side, and from the left the bar at its right does.
    x = -28
    expect(paint()).toBe(2)
    stretch = 2
    expect(paint()).toBe(2)
    x = -70
    expect(paint()).toBe(1)
    stretch = 4
    expect(paint()).toBe(2)
    x = 5000
    expect(paint()).toBe(1)
    yield* story.tick(1)
    paint()
    const before = steps
    for (let i = 0; i < 100; i++) {
      yield* story.tick(1)
      paint()
    }
    expect(steps).toBe(before)
    expect(follows).toBeGreaterThan(100)
    expect(yield* story.look(Thing, thing => thing.clip)).toBe("Walk")
    expect(steps).toBeGreaterThan(before)
    // A test that wants everything draws without a size.
    expect(paint({ size: [0, 0] })).toBe(4)
  })))

  it("asks for a sprite whose shader draws beyond it, or may do so at any moment", () => run(Effect.gen(function*() {
    const fragment = "vec4 shade(vec2 at) { return picture(at); }"
    const Grey = Draw2D.shader({ name: "Grey", fragment }), Outline = Draw2D.shader({ name: "Outline", reach: 1, fragment })
    const box = { image, x: 0, y: 0, width: 10, height: 10 }, region = [0, 0, 10, 10] as const
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 300, y: 0 })
        yield* Draw2D.Sprite.add("Plain", { ...box, region })
        yield* Draw2D.Sprite.add("None", { ...box, region, shader: undefined })
        yield* Draw2D.Sprite.add("Grey", { ...box, region, shader: Grey() })
        yield* Draw2D.Sprite.add("Outline", { ...box, region, shader: Outline() })
        yield* Draw2D.Sprite.add("Bound", { ...box, region, shader: Effect.succeed(Grey()) })
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    expect(marks(story.paint(view) as readonly Canvas.Node[])).toHaveLength(2)
  })))
})
