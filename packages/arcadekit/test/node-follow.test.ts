/** Nodes of a page that follow the nodes of a game: what they draw, what they hear, and what a rollback does to them. */
import { Cause, Effect, Exit, Layer } from "effect"
import { describe, expect, it, vi } from "vitest"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Story } from "arcadekit/testing"
import { Drive, DriveKeys } from "./fixtures/tanks/tanks.ts"
import { Page, PageView, ShellView, TankView, TurretView } from "./fixtures/tanks/view.ts"
import type { Live } from "../src/internal/node/tree.js"
import { Ears, Followed } from "../src/internal/page/follow.js"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"

type Shape = Canvas.Node
/** What a camera makes of a picture. */
type Seen = Extract<Shape, { _tag: "Group" }>
/** Every shape with where it is in its picture in the end, by its kind. */
function flat(nodes: readonly unknown[], above: Node2D.Pose = { x: 0, y: 0, angle: 0 }): { readonly tag: string; readonly at: Node2D.Pose; readonly shape: Shape }[] {
  return (nodes as readonly Shape[]).flatMap(node => {
    if (node.key.endsWith("/camera")) return flat((node as Seen).children, above)
    if (node._tag !== "Group") return [{ tag: node._tag, at: above, shape: node }]
    const m = node.transform
    return flat(node.children, m ? Node2D.compose(above, { x: m[6], y: m[7], angle: Math.atan2(m[1], m[0]) }) : above)
  })
}
const near = (pose: Node2D.Pose) => ({ x: expect.closeTo(pose.x, 3), y: expect.closeTo(pose.y, 3), angle: expect.any(Number) })

describe("tanks", () => {
  let seats = 2
  const inTanks = <A>(test: (story: Story.Local<any>) => Effect.Effect<A, any, any>) => {
    seats = 2
    return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const story = yield* Story.run(PageView, { props: { seats: Effect.sync(() => seats) } }).pipe(Effect.provide(Input.layerSeats([{ controls: [DriveKeys] }, { controls: [DriveKeys] }])))
      yield* story.tick(3)
      return yield* test(story as never)
    })).pipe(Effect.provide(Layer.merge(Canvas.layer, Jolt2D.layer))) as Effect.Effect<A>)
  }
  const views = (story: Story.Local<any>, type: { readonly key: string }) => flat(story.paint(PageView as never)).filter(({ tag }) => tag === type.key)

  it("draws each part where the game has it", () => inTanks(story => Effect.gen(function*() {
    const [camera] = story.paint(PageView as never, { size: [640, 360] }) as readonly Seen[]
    expect(camera).toMatchObject({ transform: [20, 0, 0, 0, 20, 0, 320, 180, 1] })
    const rects = views(story, { key: "Rect" })
    // Hull, health and barrel of each tank. The second one looks the other way.
    expect(rects).toHaveLength(6)
    expect(rects.map(({ at }) => at)).toEqual([
      near({ x: -5, y: 0, angle: 0 }), near({ x: -5, y: 0, angle: 0 }), near({ x: -3.9, y: 0, angle: 0 }),
      near({ x: 5, y: 0, angle: 0 }), near({ x: 5, y: 0, angle: 0 }), near({ x: 3.9, y: 0, angle: 0 })
    ])
    // A flash that nobody sees is drawn all the same, and the blast is not there at all.
    expect(views(story, { key: "Circle" })).toHaveLength(2)
  })))

  it("lets a shot be heard, and lets the display move what belongs to the page", () => inTanks(story => Effect.gen(function*() {
    yield* story.press(0, Drive.Fire)
    expect(yield* story.look(TurretView, turret => turret.shots)).toBe(1)
    expect(yield* story.look(TurretView, turret => turret.flash)).toBe(1)
    yield* story.display(1 / 16)
    expect(yield* story.look(TurretView, turret => turret.flash)).toBe(0.5)
    expect(yield* story.look(ShellView, () => true)).toBe(true)
    // It has the health the tank has now.
    yield* story.tick(60)
    expect(yield* story.look(ShellView, () => true)).toBeUndefined()
  })))

  it("plays the end of a tank that is gone, and then goes too", () => inTanks(story => Effect.gen(function*() {
    seats = 1
    yield* story.tick(2)
    const rects = views(story, { key: "Rect" })
    // Of the tank that left only the barrel is still drawn, where it was, and the blast is over it.
    expect(rects.map(({ at }) => at.x)).toEqual([-5, -5, -3.9, 3.9].map(x => expect.closeTo(x, 3)))
    expect(views(story, { key: "Circle" })).toHaveLength(3)
    yield* Effect.sleep("500 millis")
    yield* story.tick()
    expect(views(story, { key: "Rect" })).toHaveLength(3)
    expect(yield* story.look(TankView, tank => tank.leaving)).toBe(false)
  })))
  it("is a page like any other", () => { expect(Page.key).toBe("Page") })
})

describe("a surface", () => {
  class Label extends Node.Service<Label>()("Label", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.layer
      yield* Draw2D.Text.add("Score", { x: 4, y: 8, value: "3", font: "8px serif", fill: "black" })
    })
  }) {}
  const picture = Asset.from("data:text/plain,x", Asset.loader<ImageBitmap>("test/picture", { decode: () => Effect.succeed({ width: 1 } as ImageBitmap) }))
  class Scene extends Node.Service<Scene>()("Scene", {
    make: Effect.fnUntraced(function*() {
      yield* Node2D.place({ x: 100, y: 50 })
      yield* Label.add("Label")
      const image = yield* Node.load(picture)
      yield* Draw2D.Image.add("Boat", { x: 0, y: 0, width: 10, height: 10, image })
      yield* Draw2D.Camera.add("First", { zoom: 2 })
      yield* Draw2D.Camera.add("Second", { zoom: 9 })
    })
  }) {}
  const SceneView = Browser.surface(Scene, { size: [320, 180] })

  it("says why it could not be made, also when it had begun to load something", async () => {
    class Broken extends Node.Service<Broken>()("Broken", {
      make: Effect.andThen(Node.load(picture), Effect.sync((): { readonly paint: string } => { throw new TypeError("There is no paint") }))
    }) {}
    // The part that loads is made already, and what holds it is not.
    class Held extends Node.Service<Held>()("Held", {
      make: Effect.andThen(Node.box("Frame", Effect.void, Node.load(picture)), Effect.sync((): { readonly paint: string } => { throw new TypeError("There is no paint") }))
    }) {}
    for (const page of [Broken, Held]) {
      const exit = await Effect.runPromiseExit(Effect.scoped(Story.run(Browser.surface(page as typeof Broken, { size: [320, 180] }))).pipe(Effect.provide(Canvas.layer)) as Effect.Effect<unknown>)
      expect(Exit.isFailure(exit) && Cause.pretty(exit.cause)).toContain("There is no paint")
    }
  })

  it("draws a layer over the rest, where the camera does not move it, and a picture once it is loaded", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const story = yield* Story.run(SceneView), paint = () => story.paint(SceneView) as readonly Shape[]
    expect(paint().map(({ _tag }) => _tag)).toEqual(["Group", "Group"])
    yield* Effect.promise(() => vi.waitFor(() => expect(flat(paint()).map(({ tag }) => tag)).toEqual(["Image", "Text"])))
    const [world, label] = paint()
    expect(world).toMatchObject({ transform: [2, 0, 0, 0, 2, 0, -40, -10, 1] })
    expect(flat([world])).toMatchObject([{ tag: "Image", at: { x: 100, y: 50 } }])
    expect(flat([label])).toMatchObject([{ tag: "Text", at: { x: 0, y: 0 } }])
  })).pipe(Effect.provide(Layer.merge(Canvas.layer, Asset.layer())))))
})

const Pad = Input.actions("Range", { Fire: Input.button(), Save: Input.button() })
const PadKeys = Input.bind(Pad, { Fire: [Input.key("KeyF")], Save: [Input.key("KeyS")] })

/** A target per member. Whoever fires ends the target of the first member, unless somebody saved it before. */
class Target extends Node.Service<Target>()("Target", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: string }) {
    const hits = yield* Node.state(0), hit = yield* Node.signal<number>(), age = yield* Node.state(0)
    yield* Node.process(age.update(n => n + 1))
    const strike = Effect.gen(function*() {
      strikes++
      yield* hits.update(n => n + 1)
      yield* hit.emit(yield* hits.get)
    })
    return { player, hits: hits.get, hit, strike, age: age.get }
  })
}) {}
/** Something in the air. Who fires first has the lower number. */
class Dart extends Node.Service<Dart>()("Dart", {
  make: Effect.fnUntraced(function*({ by }: { readonly by: string }) {
    const at = yield* Node2D.place({ x: by === "0" ? 0 : 100, y: 0 }), beep = yield* Node.signal()
    yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + 1 })))
    yield* Node.after("50 millis", beep.emit())
    return { by, beep, x: Effect.map(at.get, ({ x }) => x) }
  })
}) {}
class Range extends Node.Service<Range>()("Range", {
  make: Effect.fnUntraced(function*({ deadly }: { readonly deadly: boolean }) {
    const darts = yield* Node.group("Darts", Dart)
    const targets = yield* Node.group("Targets", Target), safe = yield* Node.state(false)
    yield* Node.connect(Player.joined, ({ id: player }) => targets.spawn({ player }))
    yield* Node.connect(Player.anyone.pressed(Pad.Save), () => safe.set(true))
    yield* Node.connect(Player.anyone.pressed(Pad.Fire), Effect.fnUntraced(function*({ by: player }) {
      if (deadly) return yield* (yield* safe.get) ? Effect.void : targets.free(target => target.player === "0")
      yield* darts.spawn({ by: player })
      for (const target of yield* targets.all) if (target.player === player) yield* target.strike
    }))
    return { targets: Effect.map(targets.all, all => all.length) }
  })
}) {}
const RangeGame = Node.simulation(Range, { input: [Pad] })
const range = (deadly: boolean) => many(RangeGame, { room: "room", seats: 2, props: { deadly } })

let log: string[] = []
/** How often the game ran a hit, in every run of a tick on the page and in the room. */
let strikes = 0
let Surface: unknown
const note = (what: string) => Effect.sync(() => void log.push(what))
class TargetView extends Node.Service<TargetView>()("TargetView", {
  make: Effect.fnUntraced(function*(target: Node.Observed<typeof Target>) {
    const { player } = target
    yield* note(`${player} comes`)
    yield* Node.connect(target.hit, n => note(`${player} hit ${n}`))
    yield* Node.connect(target.hit.confirmed, n => note(`${player} sure ${n}`))
    yield* Node.ending(Effect.andThen(note(`${player} ends`), Effect.never).pipe(Effect.onInterrupt(() => note(`${player} is back`))))
    return { player, hits: target.hits, age: target.age, leaving: Node.leaving }
  })
}) {}
class DartView extends Node.Service<DartView>()("DartView", {
  make: Effect.fnUntraced(function*(dart: Node.Observed<typeof Dart>) {
    yield* note(`dart ${dart.by} comes`)
    yield* Node.connect(dart.beep, () => note(`dart ${dart.by} beeps`))
    yield* Node.ending(note(`dart ${dart.by} ends`))
    // What it says of its place is drawn beside it, on its way between two ticks as well.
    yield* Canvas.paint(h => Effect.map(Node.between(dart.x), x => h.circle(dart.by, { x, y: 0, radius: 1, fill: "red" })))
  })
}) {}
const pageOf = (match: ReturnType<typeof range>) => {
  class Lobby extends Node.Service<Lobby>()("Lobby", {
    make: Effect.fnUntraced(function*() {
      const arena = yield* Session.add("Arena", match.game, {
        at: Session.room("room"), props: match.props as { readonly deadly: boolean }
      })
      yield* Node.follow(Target, TargetView, { in: arena })
      yield* Node.follow(Dart, DartView, { in: arena })
      return { arena }
    })
  }) {}
  log = []
  strikes = 0
  const surface = Browser.surface(Lobby, { size: [10, 10] })
  Surface = surface
  return Effect.provide(Story.run(surface).pipe(Effect.provide(Input.layer(PadKeys))), Canvas.layer)
}

describe("in a match that goes back", () => {
  it("hears each signal once, however often its tick runs again", () => {
    const match = range(false)
    return inRoom(match, pageOf(match), ({ story, beat }) => Effect.gen(function*() {
      for (let i = 0; i < 20; i++) {
        // The page fires three times while the frames of the rival are on their way.
        yield* story.hold(0, Pad.Fire, i === 1 || i === 4 || i === 7)
        yield* story.tick()
        // The rival presses in every other tick, so every prediction of it fails and the ticks after it run again.
        yield* beat(1, i < 10 && i % 2 === 0 ? pressing(Pad.Fire) : Input.neutral)
      }
      // Eight hits on two machines are sixteen. Every other one was in a tick that ran again.
      expect(strikes).toBeGreaterThan(16 + 8)
      const mine = log.filter(it => it.startsWith("0"))
      expect(mine.filter(it => it.includes("hit"))).toEqual(["0 hit 1", "0 hit 2", "0 hit 3"])
      expect(mine.filter(it => it.includes("sure"))).toEqual(["0 sure 1", "0 sure 2", "0 sure 3"])
      // It hears of its own hit at once, and only later that nothing takes it back.
      expect(mine.indexOf("0 hit 2")).toBeLessThan(mine.indexOf("0 sure 1"))
      expect(log.filter(it => it.startsWith("1 hit"))).toEqual([1, 2, 3, 4, 5].map(n => `1 hit ${n}`))
      expect(log.filter(it => it.startsWith("1 sure"))).toEqual([1, 2, 3, 4, 5].map(n => `1 sure ${n}`))
      expect(yield* story.look(TargetView, target => target.hits)).toBe(3)
    }))
  })

  it("knows a node that a correction gave another number", () => {
    const match = range(false)
    return inRoom(match, pageOf(match), ({ story, beat, host }) => Effect.gen(function*() {
      const mine: number[] = [], theirs: number[] = [], said: unknown[] = [], stood: number[] = []
      for (let i = 0; i < 16; i++) {
        yield* story.hold(0, Pad.Fire, i === 2)
        yield* story.tick()
        // The rival fired a little earlier, and the page hears of it a little later.
        yield* beat(1, i === 0 ? pressing(Pad.Fire) : Input.neutral)
        for (const { at, shape } of flat(story.paint(Surface as never, { alpha: 0.5 }))) {
          (shape.key === "0" ? mine : theirs).push(at.x)
          said.push(shape._tag === "Circle" && shape.x)
          stood.push(at.x)
        }
      }
      expect(host.session.read(range => range.targets)).toBe(2)
      expect(log.filter(it => it.startsWith("dart")).sort()).toEqual([
        "dart 0 beeps", "dart 0 comes", "dart 1 beeps", "dart 1 comes"
      ])
      // It flies on evenly, and neither of the two is ever drawn on its way from the other one.
      expect(mine.length).toBeGreaterThan(10)
      expect(mine).toEqual([0, ...mine.slice(1).map((_, i) => i + 0.5)])
      expect(Math.min(...theirs)).toBeGreaterThanOrEqual(100)
      expect(said).toEqual(stood)
    }))
  })

  it("takes back the end of a node that was never gone, and keeps the page node", () => {
    const match = range(true)
    return inRoom(match, pageOf(match), ({ story, beat, host }) => Effect.gen(function*() {
      const seen: unknown[] = []
      yield* story.hold(0, Pad.Fire, true)
      for (let i = 0; i < 15; i++) {
        yield* story.tick()
        seen.push(yield* story.look(TargetView, target => target.leaving))
        yield* beat(1, i === 0 ? pressing(Pad.Save) : Input.neutral)
      }
      expect(host.session.read(range => range.targets)).toBe(2)
      expect(log).toEqual(expect.arrayContaining(["0 comes", "0 ends", "0 is back"]))
      expect(log.filter(it => it === "0 comes")).toHaveLength(1)
      expect(seen[0]).toBe(true)
      expect(seen.at(-1)).toBe(false)
    }))
  })
})

describe("what a page has heard", () => {
  const born = { tick: 0, random: 0 }
  const says = (tick: number, value: string, at = 0) => ({ tick, node: 5, born, at, value })
  type Said = ReturnType<typeof says>
  /** A match in which the test says what each beat brings. */
  const listening = () => {
    let now: { sure: Said[]; guessed: Said[] } = { sure: [], guessed: [] }, settled = 0
    const ears = new Ears({ running: { echoes: () => now, get confirmed() { return { tick: settled } } }, node: { tree: { guessing: (run: unknown) => run } } } as never)
    const listen = (at = 0) => {
      const heard: string[] = [], sure: string[] = []
      const followed = new Followed({} as never, ears, undefined, { id: 5, type: "Gun" } as never, {} as never, { at: undefined, id: undefined })
      const signal = ears.listen(followed, "fired", { node: { id: 5, seq: 5, born } as Live, at })
      const node = { id: 1 } as Live, add = (to: string[]) => ({ node, owner: node, seq: 0, hear: (value: string) => Effect.sync(() => void to.push(value)) })
      // The handler runs in a node of a page, and here nothing but the ledger is asked.
      ;(signal["~arcadekit/Node/Signal"] as any).tell = add(heard).hear
      ;(signal.confirmed["~arcadekit/Node/Signal"] as any).tell = add(sure).hear
      return { heard, sure, followed }
    }
    const beat = (confirmed: number, guessed: Said[], sure: Said[] = []) => {
      now = { sure, guessed }
      settled = confirmed
      Effect.runSync(ears.beat as Effect.Effect<void>)
    }
    return { ears, listen, beat }
  }

  it("does not hear again what a correction moves to another tick", () => {
    const { listen, beat } = listening(), { heard, sure } = listen()
    beat(5, [says(10, "a")])
    beat(6, [says(11, "a later")])
    beat(11, [], [says(11, "a later")])
    expect(heard).toEqual(["a"])
    expect(sure).toEqual(["a later"])
  })
  it("knows what was taken back until its tick is settled", () => {
    const { listen, beat } = listening(), { heard } = listen()
    beat(5, [says(10, "a")])
    beat(6, [])
    beat(7, [says(10, "a")])
    expect(heard).toEqual(["a"])
    beat(10, [])
    beat(11, [says(12, "b")])
    expect(heard).toEqual(["a", "b"])
  })
  it("hears each of several, and what a correction adds to a tick that is over", () => {
    const { listen, beat } = listening(), { heard } = listen()
    beat(5, [says(8, "a"), says(8, "b"), says(9, "c")])
    beat(5, [says(7, "before"), says(8, "a"), says(8, "b"), says(9, "c")])
    expect(heard).toEqual(["a", "b", "c", "before"])
  })
  it("tells a new listener nothing of what was there before it listened, and keeps signals apart", () => {
    const { listen, beat } = listening(), first = listen()
    beat(5, [says(10, "a")])
    const second = listen(), other = listen(1)
    beat(5, [says(10, "a"), says(11, "b"), says(11, "c", 1)])
    expect(first.heard).toEqual(["a", "b"])
    expect(second.heard).toEqual(["b"])
    expect(other.heard).toEqual(["c"])
  })
  it("goes on hearing a node that has another number, and forgets one that nobody follows", () => {
    const { ears, listen, beat } = listening(), { heard, followed } = listen()
    beat(5, [says(10, "a")])
    ears.move(followed, 2)
    beat(5, [{ ...says(10, "a"), node: 7 }, { ...says(11, "b"), node: 7 }, says(11, "of another")])
    ears.forget(followed)
    beat(5, [{ ...says(12, "c"), node: 7 }])
    expect(heard).toEqual(["a", "b"])
  })
})
