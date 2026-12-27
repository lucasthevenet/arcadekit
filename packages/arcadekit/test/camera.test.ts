/** The camera of the plane without a browser: where it goes on each tick, what it shows, and what it answers. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"

type Camera = typeof Draw2D.Camera.Service
type Look = Parameters<typeof Draw2D.Camera.add>[1]
const run = <A>(test: Effect.Effect<A, any, any>) =>
  Effect.runPromise(Effect.scoped(test).pipe(Effect.provide([Canvas.layer, Input.layer()])) as Effect.Effect<A>)
const size = [400, 200] as const
const park = Bounds2.make(Vec2.zero, Vec2.make(1000, 600))
const near = ({ x, y }: Vec2.Vec2) => ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) })
const at = (x: number, y: number) => near(Vec2.make(x, y))

/** A page with something in it. */
const showing = (inside: Effect.Effect<unknown, never, any>) => Effect.gen(function*() {
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(inside) as Effect.Effect<void, never, Node.Making> }) {}
  const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
  const paint = (alpha = 1) => story.paint(view, { alpha }) as readonly Canvas.Node[]
  paint()
  return { story, view, paint }
})
/** A camera on a node that the test moves, each time for one tick. */
const filming = (look: Look, start: Node2D.At = { x: 500, y: 300 }) => Effect.gen(function*() {
  let place!: Effect.Success<ReturnType<typeof Node2D.place>>, camera!: Camera
  const { story, view, paint } = yield* showing(Effect.gen(function*() {
    place = yield* Node2D.place(start)
    camera = yield* Draw2D.Camera.add("Camera", look)
  }))
  // The first tick after the first picture is where it starts.
  yield* story.tick()
  paint()
  const go = (to: Node2D.At) => Effect.gen(function*() {
    yield* place.set({ angle: 0, ...to })
    yield* story.tick()
    paint()
    return yield* camera.pose
  })
  return { story, view, paint, camera, go }
})

describe("where a camera is", () => {
  it("is where its node is, at the scale of its zoom", () => run(Effect.gen(function*() {
    const { camera, paint, go } = yield* filming({ zoom: 2 })
    expect(yield* camera.pose).toMatchObject(at(500, 300))
    expect(yield* go({ x: 520, y: 300 })).toMatchObject(at(520, 300))
    expect(yield* camera.visible).toEqual({ min: at(420, 250), max: at(620, 350) })
    expect(paint()).toMatchObject([{ _tag: "Group", transform: [2, 0, 0, 0, 2, 0, -840, -500, 1] }])
  })))

  it("shows nothing outside of its limits, and a small world in the middle", () => run(Effect.gen(function*() {
    const { camera, go } = yield* filming({ limits: park })
    expect(yield* go({ x: 990, y: 10 })).toMatchObject(at(800, 100))
    expect((yield* camera.visible).max.x).toBeCloseTo(park.max.x, 9)
    const small = yield* filming({ limits: Bounds2.make(Vec2.zero, Vec2.make(300, 600)) })
    expect(yield* small.go({ x: 290, y: 20 })).toMatchObject(at(150, 100))
  })))

  it("stays upright, or turns with its node and keeps to its limits with all four corners", () => run(Effect.gen(function*() {
    const upright = yield* filming({}, { x: 500, y: 300, angle: 1 })
    expect((yield* upright.camera.pose).angle).toBe(0)
    const { camera, go } = yield* filming({ limits: park, turns: true })
    expect(yield* go({ x: 0, y: 0, angle: Math.PI / 2 })).toEqual({ ...at(100, 200), angle: Math.PI / 2 })
    yield* go({ x: 0, y: 0, angle: 0.6 })
    const { min } = yield* camera.visible
    expect(min).toEqual(at(0, 0))
  })))

  it("shows all of its limits when it fits them", () => run(Effect.gen(function*() {
    const { camera, go } = yield* filming({ limits: park, zoom: "fit" })
    expect(yield* go({ x: 0, y: 0 })).toMatchObject(at(500, 300))
    expect(yield* camera.worldToScreen(park.min)).toEqual(near({ x: 200 - 500 / 3, y: 0 }))
    expect(yield* camera.worldToScreen(park.max)).toEqual(near({ x: 200 + 500 / 3, y: 200 }))
  })))

  it("goes along when its node passes a margin, which is a part of the way to the edge", () => run(Effect.gen(function*() {
    const { go } = yield* filming({ drag: { right: 0.5, bottom: 1 }, zoom: 2 })
    expect(yield* go({ x: 549, y: 349 })).toMatchObject(at(500, 300))
    expect(yield* go({ x: 560, y: 351 })).toMatchObject(at(510, 301))
    // There is no margin at the left and at the top.
    expect(yield* go({ x: 505, y: 300 })).toMatchObject(at(505, 300))
    const all = yield* filming({ drag: 0.1 })
    expect(yield* all.go({ x: 521, y: 289 })).toMatchObject(at(501, 299))
  })))

  it("moves the view by its offset past the limits, and as it is turned", () => run(Effect.gen(function*() {
    const { go } = yield* filming({ limits: park, offset: Vec2.make(-30, 10) })
    expect(yield* go({ x: 0, y: 300 })).toMatchObject(at(170, 310))
    const turned = yield* filming({ turns: true, offset: Vec2.make(-30, 10) })
    expect(yield* turned.go({ x: 0, y: 0, angle: Math.PI / 2 })).toMatchObject(at(-10, -30))
  })))
})

describe("smoothing", () => {
  it("leaves the same part of the way after the same time, whatever a tick is", () => run(Effect.gen(function*() {
    const { go } = yield* filming({ smoothing: "200 millis" }, { x: 0, y: 0 })
    let last = yield* go({ x: 100, y: 0 })
    // The node was there after one tick, and the camera went after it on its way.
    const first = 100 * (1 - Math.exp(-1 / 12)) * 12
    expect(last.x).toBeCloseTo(100 - first, 6)
    for (let i = 0; i < 12; i++) last = yield* go({ x: 100, y: 0 })
    expect(last.x).toBeCloseTo(100 - first / Math.E, 6)
  })))

  it("lags behind an even way by the time that it says", () => run(Effect.gen(function*() {
    const { go } = yield* filming({ smoothing: "200 millis" }, { x: 0, y: 0 })
    let last = { x: 0 }
    for (let i = 1; i <= 300; i++) last = yield* go({ x: 5 * i, y: 0 })
    // It goes 300 per second, so 200 milliseconds are 60.
    expect(1500 - last.x).toBeCloseTo(60, 6)
  })))

  it("slows down into a limit, and is drawn on its way between two ticks", () => run(Effect.gen(function*() {
    const { camera, go, paint } = yield* filming({ limits: park, smoothing: "200 millis" })
    const a = yield* go({ x: 5000, y: 300 }), b = yield* go({ x: 5000, y: 300 })
    expect(a.x).toBeLessThan(b.x)
    expect(b.x).toBeLessThan(800)
    paint(0.5)
    expect((yield* camera.pose).x).toBeCloseTo((a.x + b.x) / 2, 9)
    for (let i = 0; i < 300; i++) yield* go({ x: 5000, y: 300 })
    expect((yield* camera.pose).x).toBeCloseTo(800, 6)
  })))

  it("goes there at once after a snap", () => run(Effect.gen(function*() {
    const { camera, go } = yield* filming({ smoothing: "1 second", drag: 0.5 }, { x: 0, y: 0 })
    expect((yield* go({ x: 900, y: 0 })).x).toBeLessThan(20)
    yield* camera.snap
    expect(yield* go({ x: 700, y: 0 })).toMatchObject(at(700, 0))
  })))

  it("goes after everything else has moved, wherever in the tree that is", () => run(Effect.gen(function*() {
    const behind = (first: "camera" | "target") => Effect.gen(function*() {
      let camera!: Camera, x!: Node.State<number>
      class Target extends Node.Service<Target>()("Target", {
        make: Effect.gen(function*() {
          x = yield* Node.state(0)
          yield* Node.process(x.update(x => x + 5))
        })
      }) {}
      class Eye extends Node.Service<Eye>()("Eye", {
        make: Effect.gen(function*() {
          yield* Node2D.bind(Effect.suspend(() => Effect.map(x?.get ?? Effect.succeed(0), x => ({ x, y: 0 }))))
          camera = yield* Draw2D.Camera.add("Camera", { smoothing: "200 millis" })
        })
      }) {}
      const { story, paint } = yield* showing(first === "camera"
        ? Effect.andThen(Eye.add("Eye"), Target.add("Target")) : Effect.andThen(Target.add("Target"), Eye.add("Eye")))
      yield* story.tick(60)
      paint()
      return (yield* x.get) - (yield* camera.pose).x
    })
    const far = yield* behind("target")
    expect(yield* behind("camera")).toBe(far)
    // 200 milliseconds at 300 per second, less what is left of the start. A camera that went first would be 5 further.
    expect(far).toBeCloseTo(60 * (1 - Math.exp(-5)), 1)
  })))
})

describe("a shake", () => {
  it("moves the picture by units of the surface and dies away, and the strongest one counts", () => run(Effect.gen(function*() {
    const { camera, story, paint } = yield* filming({ zoom: 4, limits: park })
    const shift = Effect.map(camera.worldToScreen(Vec2.make(500, 300)), ({ x, y }) => Math.hypot(x - 200, y - 100))
    expect(yield* shift).toBeCloseTo(0, 9)
    yield* camera.shake({ amplitude: 20, duration: "500 millis" })
    yield* camera.shake({ amplitude: 5, duration: "500 millis" })
    const seen: number[] = []
    for (let i = 0; i < 40; i++) {
      yield* story.tick()
      paint(0.5)
      const past = Math.min(1, (i + 0.5) / 30), now = yield* shift
      expect(now).toBeLessThanOrEqual(20 * Math.SQRT2 * (1 - past) ** 2 + 1e-9)
      seen.push(now)
      // It is about the picture. The camera is where it was.
      expect(yield* camera.pose).toMatchObject(at(500, 300))
    }
    expect(Math.max(...seen)).toBeGreaterThan(10)
    expect(seen.slice(31).every(n => n < 1e-9)).toBe(true)
  })))
})

describe("what a camera answers", () => {
  it("turns points into each other, also while it is turned, moved, at a limit and shaking", () => run(Effect.gen(function*() {
    const { camera, go, paint } = yield* filming({
      zoom: 1.7, limits: park, smoothing: "100 millis", drag: 0.2, offset: Vec2.make(7, -3), turns: true
    })
    yield* camera.shake({ amplitude: 30, duration: "1 second" })
    for (let i = 0; i < 30; i++) {
      yield* go({ x: 500 + 25 * i, y: 300 - 9 * i, angle: i / 10 })
      paint(i / 30)
      const point = Vec2.make(i * 71 % 1000, i * 170 % 600)
      expect(yield* camera.screenToWorld(yield* camera.worldToScreen(point))).toEqual(near(point))
    }
  })))

  it("answers a handler for the picture that was seen, and a prop for the one that is drawn", () => run(Effect.gen(function*() {
    let zoom = 1, camera!: Camera
    const { story, paint } = yield* showing(Effect.gen(function*() {
      yield* Node2D.place({ x: 0, y: 0 })
      camera = yield* Draw2D.Camera.add("Camera", { zoom: Effect.sync(() => zoom) })
      yield* Node.box("Hud", Draw2D.layer, Draw2D.Circle.add("Mark", {
        x: Effect.map(camera.worldToScreen(Vec2.make(10, 0)), ({ x }) => x), y: 0, radius: 1, fill: "red"
      }))
    }))
    zoom = 3
    yield* story.tick()
    expect((yield* camera.worldToScreen(Vec2.make(10, 0))).x).toBe(210)
    expect(paint()[1]).toMatchObject({ children: [{ _tag: "Circle", x: 230 }] })
    expect((yield* camera.worldToScreen(Vec2.make(10, 0))).x).toBe(230)
  })))

  it("says what is wrong with its props", () => run(Effect.gen(function*() {
    for (const [look, message] of [
      [{ zoom: 0 }, "zoom above 0"], [{ zoom: NaN }, "zoom above 0"], [{ zoom: "fit" }, "needs limits to fit"],
      [{ smoothing: "-1 seconds" }, "time of 0 or more"], [{ smoothing: "Infinity" }, "time of 0 or more"]
    ] as const) {
      yield* Effect.sync(() => expect(() => Effect.runSync(Effect.scoped(filming(look as never)).pipe(Effect.provide([Canvas.layer, Input.layer()])) as never), JSON.stringify(look)).toThrow(message))
    }
    const { go } = yield* filming({ drag: 1.5 })
    expect(yield* Effect.flip(go({ x: 0, y: 0 }))).toMatchObject({ cause: { message: expect.stringContaining("from 0 to 1") } })
    const { camera } = yield* filming({})
    for (const shake of [{ amplitude: -1, duration: 5 }, { amplitude: 1, duration: 0 }, { amplitude: NaN, duration: 5 }]) {
      expect(String(yield* Effect.catchCause(camera.shake(shake), cause => Effect.succeed(cause)))).toContain("A shake has")
    }
  })))

  it("refuses a prop that asks the camera itself", () => run(Effect.sync(() => {
    let camera: Camera | undefined
    const zoom = Effect.suspend(() => camera ? Effect.map(camera.pose, ({ x }) => x) : Effect.succeed(1))
    expect(() => Effect.runSync(Effect.scoped(showing(Effect.gen(function*() {
      camera = yield* Draw2D.Camera.add("Camera", { zoom })
    }))).pipe(Effect.provide([Canvas.layer, Input.layer()])) as never)).toThrow("A prop of this camera asks the camera itself")
  })))
})

describe("the current camera", () => {
  it("is the one that was chosen last, and the one before it when that is gone or nowhere", () => run(Effect.gen(function*() {
    const cameras = new Map<string, Camera>()
    let there = true, shots!: Node.Group<{ readonly name: string; readonly x: number }, unknown>
    class Spot extends Node.Service<Spot>()("Spot", {
      make: Effect.fnUntraced(function*({ name, x }: { readonly name: string; readonly x: number }) {
        yield* Node2D.bind(Effect.sync(() => name !== "b" || there ? { x, y: 0 } : undefined))
        cameras.set(name, yield* Draw2D.Camera.add("Camera", {}))
      })
    }) {}
    class Shot extends Node.Service<Shot>()("Shot", {
      make: Effect.fnUntraced(function*({ name, x }: { readonly name: string; readonly x: number }) {
        yield* Node2D.place({ x, y: 0 })
        const camera = yield* Draw2D.Camera.add("Camera", {})
        cameras.set(name, camera)
        yield* camera.makeCurrent
      })
    }) {}
    const { story, paint } = yield* showing(Effect.gen(function*() {
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
      yield* Spot.add("A", { name: "a", x: 100 })
      yield* Spot.add("B", { name: "b", x: 200 })
      shots = yield* Node.group("Shots", Shot)
      // A picture of its own has a camera of its own.
      yield* Node.box("Map", Draw2D.layer, Spot.add("M", { name: "map", x: 900 }))
    }))
    const now = Effect.gen(function*() {
      yield* story.tick()
      const [world] = paint() as readonly Extract<Canvas.Node, { _tag: "Group" }>[], names: string[] = []
      for (const [name, camera] of cameras) if (yield* camera.current) names.push(name)
      return `${names.join(" ")} at ${200 - world!.transform![6]}`
    })
    expect(yield* now).toBe("a map at 100")
    yield* cameras.get("b")!.makeCurrent
    expect(yield* now).toBe("b map at 200")
    yield* shots.spawn({ name: "shot", x: 300 })
    expect(yield* now).toBe("map shot at 300")
    yield* shots.free()
    cameras.delete("shot")
    expect(yield* now).toBe("b map at 200")
    there = false
    expect(yield* now).toBe("a map at 100")
    there = true
    yield* cameras.get("a")!.makeCurrent
    expect(yield* now).toBe("a map at 100")
  })))
})

describe("a part of the surface", () => {
  const part = { x: 300, y: 50, width: 100, height: 100 }

  it("has a camera of its own, whose limits and margins are for that part", () => run(Effect.gen(function*() {
    let camera!: Camera
    const { paint } = yield* showing(Node.box("Map", Draw2D.viewport(part), Effect.gen(function*() {
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
      camera = yield* Draw2D.Camera.add("Camera", { limits: park, zoom: 0.5 })
    })))
    expect(yield* camera.pose).toMatchObject(at(100, 100))
    expect(yield* camera.worldToScreen(Vec2.zero)).toEqual(at(300, 50))
    expect(paint()).toMatchObject([{ children: [{ clip: part, children: [{ transform: [0.5, 0, 0, 0, 0.5, 0, 300, 50, 1] }] }] }])
  })))

  it("is drawn from its corner without a camera, and can move", () => run(Effect.gen(function*() {
    let x = 300
    const { paint } = yield* showing(Node.box("Map", Draw2D.viewport(Effect.sync(() => ({ ...part, x }))),
      Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })))
    const inside = { children: [{ transform: [1, 0, 0, 0, 1, 0, 200, 50, 1], children: [{ _tag: "Circle" }] }] }
    x = 200
    expect(paint()).toMatchObject([{ children: [{ clip: { ...part, x }, ...inside }] }])
  })))

  it("holds controls, which lie in it and are cut at its edge", () => run(Effect.gen(function*() {
    const { story, view } = yield* showing(Node.box("Side", Draw2D.viewport(part), Effect.all([
      UI.Label.add("Corner", { text: "Corner", align: { x: "end", y: "end" } }),
      UI.Label.add("Long", { text: "A name that is too long", align: { x: "start", y: "start" }, wrap: false } as never)
    ])))
    const all = yield* story.ui(view).all, [corner, long] = all
    expect(corner!.rect.x + corner!.rect.width).toBeCloseTo(400, 6)
    expect(corner!.rect.y + corner!.rect.height).toBeCloseTo(150, 6)
    expect(long!.rect).toMatchObject({ x: 300, y: 50 })
  })))
})
