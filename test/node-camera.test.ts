/** Where `Draw2D.Camera` looks: how it follows its node, where it stops, and that controls are where it shows them. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Bounds2, Vec2 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { UI } from "arcadekit/ui"
import { many } from "./hosting.ts"
import { inRoom, pressing } from "./page-room.ts"

type Inside = Effect.Effect<unknown, never, any>
type Props = Parameters<typeof Draw2D.Camera.make>[0]
const size = [320, 180] as const
/** A page whose node does this in its `make`. */
function pageOf(make: () => Inside) {
  class Page extends Node.Service<Page>()("Page", { make: () => Effect.asVoid(make()) as Effect.Effect<void> }) {}
  return Browser.surface(Page, { size })
}
const run = <A>(test: Effect.Effect<A, unknown, any>) =>
  Effect.runPromise(test.pipe(Effect.provide(Canvas.layer), Effect.scoped) as Effect.Effect<A>)
const camerasOf = (nodes: readonly unknown[]): readonly Camera2D.Camera[] => (nodes as readonly Canvas.Node[]).flatMap(node =>
  node._tag === "Camera" ? [node.camera] : node._tag === "Group" ? camerasOf(node.children) : [])
const near = ({ x, y }: Vec2.Vec2) => ({ x: expect.closeTo(x, 6), y: expect.closeTo(y, 6) })

/** A camera on a node that the test moves by hand, and the middle of what it shows. */
const following = (props: Props, at: Partial<Node2D.Pose> = {}) => Effect.gen(function*() {
  const target = { x: 0, y: 0, angle: 0, ...at }
  let camera: Draw2D.Looking | undefined
  const view = pageOf(() => Node.box("Eye", Node2D.bind(Effect.sync(() => target)), Effect.gen(function*() {
    camera = yield* Draw2D.Camera.add("Camera", props)
  })))
  const story = yield* Story.run(view)
  yield* story.tick()
  const look = (options?: Story.PaintOptions) => camerasOf(story.paint(view, options))[0]!
  return { target, story, look, center: (options?: Story.PaintOptions) => look(options).center, camera: camera! }
})
const park = { min: { x: 0, y: 0 }, max: { x: 1000, y: 500 } }

describe("the edges of the world", () => {
  it("never shows past its bounds, however far its node goes and however much it shows", () => run(Effect.gen(function*() {
    let zoom = 1
    const { target, center, look } = yield* following({ bounds: park, zoom: Effect.sync(() => zoom) })
    expect(center()).toEqual(near({ x: 160, y: 90 }))
    Object.assign(target, { x: 400, y: 260 })
    expect(center()).toEqual({ x: 400, y: 260 })
    Object.assign(target, { x: 5000, y: 5000 })
    expect(center()).toEqual(near({ x: 840, y: 410 }))
    zoom = 2
    expect(center()).toEqual(near({ x: 920, y: 455 }))
    expect(look().visible.max).toEqual(near(park.max))
  })))

  it("shows a world that is smaller than the view in the middle", () => run(Effect.gen(function*() {
    const { center } = yield* following({ bounds: Bounds2.make({ x: 0, y: 0 }, { x: 200, y: 500 }) }, { x: 190, y: 300 })
    expect(center()).toEqual(near({ x: 100, y: 300 }))
  })))

  it("is open on each side that is left out", () => run(Effect.gen(function*() {
    const { target, center } = yield* following({ bounds: { min: { x: 0 }, max: { y: 500 } } }, { x: -900, y: -900 })
    expect(center()).toEqual(near({ x: 160, y: -900 }))
    Object.assign(target, { x: 9000, y: 9000 })
    expect(center()).toEqual(near({ x: 9000, y: 410 }))
  })))

  it("stops where the pure camera stops", () => run(Effect.gen(function*() {
    const { center } = yield* following({ bounds: park, zoom: 1.5 }, { x: 30, y: 480, angle: 1 })
    // It stays upright, so the turn of its node takes nothing from what it may show.
    expect(center()).toEqual(near(Camera2D.make({ viewport: Viewport.make(...size), bounds: park, zoom: 1.5, center: { x: 30, y: 480 } }).center))
  })))

  it("holds them at once when the surface gets another size", () => run(Effect.gen(function*() {
    const { story, target, center } = yield* following({ bounds: park, smoothing: 5 })
    expect(center()).toEqual(near({ x: 160, y: 90 }))
    expect(center({ size: [800, 400] })).toEqual(near({ x: 400, y: 200 }))
    // Drawing it again at a new size takes no time, so it goes nowhere else.
    target.x = 700
    expect(center({ size: [600, 400] })).toEqual(near({ x: 400, y: 200 }))
    yield* story.tick()
    expect(center({ size: [600, 400] }).x).toBeGreaterThan(400)
  })))
})

describe("an offset", () => {
  it("moves the picture last, past the bounds and at once, whichever way the node is turned", () => run(Effect.gen(function*() {
    let side = 50
    const { target, center, camera } = yield* following(
      { offset: Effect.sync(() => ({ x: side, y: -20 })), bounds: park, smoothing: 5 }, { x: 400, y: 200, angle: 2 }
    )
    expect(center()).toEqual(near({ x: 450, y: 180 }))
    side = -50
    expect(center()).toEqual(near({ x: 350, y: 180 }))
    target.x = 0
    yield* camera.snap
    // The bounds hold the camera at 160, and the picture is moved from there.
    expect(center()).toEqual(near({ x: 110, y: 180 }))
    expect(yield* camera.screenToWorld({ x: 0, y: 0 })).toEqual(near({ x: -50, y: 90 }))
  })))

  it("leaves nothing behind when it is over", () => run(Effect.gen(function*() {
    let offset = Vec2.zero
    const props = { deadZone: { x: 100, y: 40 }, smoothing: 5 }
    const shaken = yield* following({ ...props, offset: Effect.sync(() => offset) }), calm = yield* following(props)
    for (let i = 0; i < 12; i++) {
      offset = i > 2 && i < 9 ? Vec2.make(i % 2 ? 70 : -70, 30) : Vec2.zero
      for (const { target, story } of [shaken, calm]) {
        target.x = i * 20
        yield* story.tick()
      }
      expect(shaken.center()).toEqual(near(Vec2.add(calm.center(), offset)))
    }
  })))
})

describe("a dead zone", () => {
  it("lets the target move in it, and goes with it at its edge", () => run(Effect.gen(function*() {
    const { target, center } = yield* following({ deadZone: { x: 100, y: 40 } }, { x: 400, y: 200 })
    expect(center()).toEqual(near({ x: 400, y: 200 }))
    Object.assign(target, { x: 449, y: 181 })
    expect(center()).toEqual(near({ x: 400, y: 200 }))
    Object.assign(target, { x: 480, y: 150 })
    expect(center()).toEqual(near({ x: 430, y: 170 }))
    // It turns back, and has the whole zone before the camera does too.
    target.x = 381
    expect(center().x).toBeCloseTo(430)
    target.x = 370
    expect(center().x).toBeCloseTo(420)
  })))

  it("still reaches the edges of the world", () => run(Effect.gen(function*() {
    const { story, target, center } = yield* following({ deadZone: { x: 100, y: 40 }, bounds: park, smoothing: 20 }, { x: 400, y: 200 })
    center()
    Object.assign(target, { x: 0, y: 0 })
    yield* story.tick(120)
    expect(center()).toEqual(near({ x: 160, y: 90 }))
  })))
})

describe("smoothing", () => {
  it("begins on its target, and goes the same share of the way in each second", () => run(Effect.gen(function*() {
    const { story, target, center } = yield* following({ smoothing: 5 }, { x: 400, y: 200 })
    expect(center()).toEqual({ x: 400, y: 200 })
    target.x = 1400
    yield* story.tick(30)
    // Nothing looked for half a second, and it is where it would be otherwise.
    expect(center().x).toBeCloseTo(1400 - 1000 * Math.exp(-2.5))
    yield* story.tick(30)
    expect(center().x).toBeCloseTo(1400 - 1000 * Math.exp(-5))
  })))

  it("follows a target that moves the same way on a slow display as on a fast one", async () => {
    /** Two seconds, with a frame after so many ticks, at each of these parts of the last one. */
    const drive = (ticks: number, alphas: readonly number[]) => run(Effect.gen(function*() {
      const { story, target, center } = yield* following({ smoothing: 5, deadZone: { x: 40, y: 0 } })
      const seen: number[] = []
      center()
      for (let tick = 0; tick < 120; tick += ticks) {
        yield* story.tick(ticks)
        for (const alpha of alphas) {
          target.x = (tick + ticks - 1 + alpha) * 5
          center({ alpha })
        }
        if ((tick + ticks) % 20 === 0) seen.push(center().x)
      }
      return seen
    }))
    const slow = await drive(2, [1]), fast = await drive(1, [0.25, 0.5, 0.75, 1])
    expect(slow).toHaveLength(6)
    // They differ by less than the target moves in one frame of the slow one, which is 10.
    slow.forEach((x, i) => expect(Math.abs(x - fast[i]!)).toBeLessThan(5))
    // At 300 units a second it is 60 behind, and the target is 20 ahead before it follows at all.
    expect(Math.abs(fast.at(-1)! - (600 - 20 - 60))).toBeLessThan(1)
  })

  it("goes on once for a frame that is drawn or laid out again", () => run(Effect.gen(function*() {
    const { story, target, center } = yield* following({ smoothing: 5 })
    center()
    target.x = 100
    yield* story.tick()
    const first = center({ alpha: 0.5 })
    expect(first.x).toBeGreaterThan(0)
    expect(center({ alpha: 0.5 })).toEqual(near(first))
    // A clock that begins again can be a part of a tick behind.
    expect(center({ alpha: 0.25 })).toEqual(near(first))
    expect(center({ alpha: 0.75 }).x).toBeGreaterThan(first.x)
  })))

  it("comes to rest at an edge as it does anywhere else", () => run(Effect.gen(function*() {
    const { story, target, center } = yield* following({ smoothing: 5, bounds: park }, { x: 400, y: 200 })
    center()
    target.x = -100_000
    yield* story.tick(12)
    expect(center().x).toBeCloseTo(160 + 240 * Math.exp(-1))
    // It is not behind when its target comes back.
    yield* story.tick(600)
    center()
    target.x = 200
    yield* story.tick(12)
    expect(center().x).toBeCloseTo(200 - 40 * Math.exp(-1))
  })))

  it("can be turned off while it is behind", () => run(Effect.gen(function*() {
    let smoothing: number | undefined = 5
    const { story, target, center } = yield* following({ smoothing: Effect.sync(() => smoothing) })
    center()
    target.x = 100
    yield* story.tick()
    expect(center().x).toBeLessThan(20)
    smoothing = undefined
    expect(center().x).toBe(100)
    smoothing = 5
    yield* story.tick()
    expect(center().x).toBeCloseTo(100)
  })))
})

/** It drives on, and then it is somewhere else from one tick to the next. */
const Pad = Input.actions("Warp", { Go: Input.button([Input.key("KeyG")]), Stop: Input.button([Input.key("KeyS")]) })
class Rover extends Node.Service<Rover>()("Rover", {
  make: Effect.gen(function*() {
    const place = yield* Node2D.place({ x: 0, y: 0 }), warped = yield* Node.signal()
    yield* Node.process(place.update(at => ({ ...at, x: at.x + 1 })))
    yield* Node.connect(Player.anyone.pressed(Pad.Go), () => Effect.andThen(place.update(at => ({ ...at, x: at.x + 1000 })), warped.emit()))
    return { warped }
  })
}) {}
const Drive = Node.simulation(Rover, { input: [Pad] })
const viewOf = (snaps: boolean) => class RoverView extends Node.Service<RoverView>()("RoverView", {
  make: Effect.fnUntraced(function*(rover: Node.Observed<typeof Rover>) {
    const camera = yield* Draw2D.Camera.add("Camera", { smoothing: 5 })
    if (snaps) yield* Node.connect(rover.warped, () => camera.snap)
  })
}) {}

describe("a target that is suddenly somewhere else", () => {
  const drawn = (snaps: boolean) => run(Effect.gen(function*() {
    const page = pageOf(() => Effect.gen(function*() {
      yield* Node.follow(Rover, viewOf(snaps), { in: yield* Session.add("Match", Drive) })
    }))
    const story = yield* Story.run(page, { input: [Pad] }), seen: number[] = []
    const frames = () => [0, 0.4, 0.8].forEach(alpha => seen.push(camerasOf(story.paint(page, { alpha }))[0]!.center.x))
    yield* story.tick(3)
    frames()
    seen.length = 0
    yield* story.hold(0, Pad.Go, true)
    for (let i = 0; i < 3; i++) {
      yield* story.tick()
      frames()
    }
    return seen
  }))

  it("is glided to, or snapped to with nothing left of the way", async () => {
    const [glides, snaps] = [await drawn(false), await drawn(true)]
    expect(Math.max(...glides)).toBeLessThan(200)
    // While the display shows the tick of the warp, the target is still on its way, and the camera is on it.
    expect(snaps.slice(0, 4)).toEqual([3, 3 + 0.4 * 1001, 3 + 0.8 * 1001, 1004].map(x => expect.closeTo(x)))
    // Then it follows as before, a little behind.
    snaps.slice(4).forEach((x, i) => {
      expect(x).toBeLessThanOrEqual(1004 + [0.4, 0.8, 1, 1.4, 1.8][i]!)
      expect(x).toBeGreaterThanOrEqual(1004)
    })
  })

  it("is snapped to between two ticks as well, and by nothing that only looks", () => run(Effect.gen(function*() {
    const { story, target, center, camera } = yield* following({ smoothing: 5, deadZone: { x: 50, y: 50 } })
    center()
    target.x = 500
    expect(center().x).toBe(0)
    expect(() => story.read(() => camera.snap).pipe(Effect.runSync)).toThrow()
    yield* camera.snap
    expect(center().x).toBe(500)
  })))

  it("is only a target that moved when a rollback corrects it", () => {
    /** The rival stops the ball, and the page hears of that some ticks later. */
    class Ball extends Node.Service<Ball>()("Ball", {
      make: Effect.gen(function*() {
        const place = yield* Node2D.place({ x: 0, y: 0 }), stopped = yield* Node.state(false)
        yield* Node.connect(Player.anyone.pressed(Pad.Stop), () => stopped.set(true))
        yield* Node.process(Effect.gen(function*() {
          if (!(yield* stopped.get)) yield* place.update(at => ({ ...at, x: at.x + 20 }))
        }))
      })
    }) {}
    let made = 0, there = 0
    class BallView extends Node.Service<BallView>()("BallView", {
      make: (_: Node.Observed<typeof Ball>) => Effect.gen(function*() {
        made++
        yield* Draw2D.Camera.add("Camera", { smoothing: 5 })
        yield* Canvas.paint(() => Effect.as(Effect.tap(Node2D.pose, ({ x }) => Effect.sync(() => { there = x })), null))
      })
    }) {}
    const match = many(Node.simulation(Ball, { input: [Pad] }), { room: "room", seats: 2 })
    const page = pageOf(() => Effect.gen(function*() {
      yield* Node.follow(Ball, BallView, { in: yield* Session.add("Match", match.game, { at: Session.room("room") }) })
    }))
    return inRoom(match, Story.run(page, { input: [Pad] }).pipe(Effect.provide(Canvas.layer)), ({ story, beat }) => Effect.gen(function*() {
      const targets: number[] = [], centers: number[] = []
      for (let i = 0; i < 40; i++) {
        yield* story.tick()
        yield* beat(1, i === 10 ? pressing(Pad.Stop) : Input.neutral)
        centers.push(camerasOf(story.paint(page))[0]!.center.x)
        targets.push(there)
      }
      const steps = (all: readonly number[]) => all.slice(1).map((x, i) => x - all[i]!)
      // The ball goes back by several ticks at once, and the camera turns around without a jump.
      expect(Math.min(...steps(targets))).toBeLessThanOrEqual(-40)
      expect(Math.min(...steps(centers))).toBeGreaterThan(-20)
      expect(Math.max(...steps(centers))).toBeLessThanOrEqual(20.001)
      expect(centers.at(-1)! - targets.at(-1)!).toBeCloseTo(0, -1)
      expect(made).toBe(1)
    }))
  })

  it("is reached while a session that it is in stands still", () => run(Effect.gen(function*() {
    let frozen = false
    const page = pageOf(() => Effect.gen(function*() {
      const match = yield* Session.add("Match", Drive, { frozen: Effect.sync(() => frozen) })
      yield* Node.follow(Rover, viewOf(false), { in: match })
    }))
    const story = yield* Story.run(page, { input: [Pad] }), center = () => camerasOf(story.paint(page))[0]!.center.x
    center()
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(2)
    expect(center()).toBeLessThan(200)
    frozen = true
    yield* story.tick(300)
    expect(center()).toBeCloseTo(1002, 0)
  })))
})

describe("more than one camera", () => {
  it("each follow on their own: one of a layer, and one node on two surfaces", () => run(Effect.gen(function*() {
    const at = { x: 0, y: 0 }
    class Scene extends Node.Service<Scene>()("Scene", {
      make: Effect.gen(function*() {
        yield* Node.box("Eye", Node2D.bind(Effect.sync(() => at)), Draw2D.Camera.add("Camera", { smoothing: 5, bounds: park }))
        yield* Node.box("Map", Draw2D.layer, Effect.andThen(
          Node.box("Eye", Node2D.bind(Effect.sync(() => at)), Draw2D.Camera.add("Camera", { zoom: 0.5 })),
          Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 1, fill: "red" })
        ))
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", { make: () => Scene.add("Scene") }) {}
    // The same node is in both, and the smaller one lets it closer to the edge.
    const large = Browser.surface(Page, { size: [600, 300] }), small = Browser.surface(Scene, { size: [100, 100] })
    const story = yield* Story.run(large)
    const centers = () => [large, small].map(view => camerasOf(story.paint(view)).map(({ center }) => center))
    expect(centers()).toEqual([[near({ x: 300, y: 150 }), near({ x: 0, y: 0 })], [near({ x: 50, y: 50 }), near({ x: 0, y: 0 })]])
    Object.assign(at, { x: 500, y: 250 })
    yield* story.tick(12)
    const part = 1 - Math.exp(-1)
    expect(centers()).toEqual([
      [near({ x: 300 + 200 * part, y: 150 + 100 * part }), near(at)], [near({ x: 50 + 450 * part, y: 50 + 200 * part }), near(at)]
    ])
  })))
})

describe("a point of the surface", () => {
  it("is a point of the world, where the camera was last drawn", () => run(Effect.gen(function*() {
    const { story, target, look, camera } = yield* following({ zoom: 2, bounds: park, smoothing: 5 }, { x: 0, y: 300 })
    expect(yield* camera.screenToWorld({ x: 0, y: 0 })).toBeUndefined()
    look()
    expect(yield* camera.screenToWorld({ x: 0, y: 90 })).toEqual(near({ x: 0, y: 300 }))
    target.x = 600
    yield* story.tick(6)
    const now = look()
    expect(now.center.x).toBeGreaterThan(80)
    expect(yield* camera.screenToWorld({ x: 200, y: 30 })).toEqual(near(now.screenToWorld(Vec2.make(200, 30))))
  })))
})

describe("a control under a camera with bounds and an offset", () => {
  it("is pressed where it is drawn", () => run(Effect.gen(function*() {
    let pressed = 0, zoom = 1
    const at = { x: 60, y: 60 }
    const view = pageOf(() => Effect.gen(function*() {
      yield* Node.box("Eye", Node2D.bind(Effect.sync(() => at)), Draw2D.Camera.add("Camera", {
        zoom: Effect.sync(() => zoom), bounds: park, offset: { x: 90, y: 0 }, deadZone: { x: 20, y: 20 }, smoothing: 5
      }))
      yield* Node.box("Door", Node2D.place({ x: 200, y: 100 }), Effect.gen(function*() {
        const open = yield* UI.Button.add("Open", { label: "Open", minWidth: 80, maxWidth: 80, minHeight: 50, maxHeight: 50 })
        yield* Node.connect(open.pressed, () => Effect.sync(() => { pressed++ }))
      }))
    }))
    const story = yield* Story.run(view), ui = story.ui(view)
    const agree = Effect.gen(function*() {
      const { rect, tap } = yield* ui.find("button", "Open"), [camera] = camerasOf(story.paint(view))
      const corner = camera!.worldToScreen(Vec2.make(200, 100))
      expect(rect).toMatchObject({ ...near(corner), width: expect.closeTo(80 * zoom), height: expect.closeTo(50 * zoom) })
      yield* tap
      return corner
    })
    // The bounds hold the camera at 160, 90, and the offset moves the picture from there.
    expect(yield* agree).toEqual(near({ x: 110, y: 100 }))
    // It is on its way, and on the next frame it is somewhere else again.
    Object.assign(at, { x: 260, y: 160 })
    zoom = 1.5
    yield* story.tick(3)
    const first = yield* agree
    yield* story.tick(3)
    expect((yield* agree).x).toBeLessThan(first.x - 1)
    expect(pressed).toBe(3)
  })))
})

it("refuses what a camera cannot do", () => run(Effect.gen(function*() {
  for (const [props, says] of [
    [{ smoothing: 0 }, "Invalid smoothing 0"], [{ smoothing: Infinity }, "Invalid smoothing Infinity"],
    [{ deadZone: { x: -1, y: 0 } }, "Invalid follow options"], [{ bounds: { min: { x: 5 }, max: { x: 4 } } }, "Inverted bounds"]
  ] as const) {
    const { look } = yield* following(props)
    expect(() => [look(), look()], says).toThrow(says)
  }
})))
