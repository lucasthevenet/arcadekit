/** Sounds with a place, on the silent device: how far they are from the ears of their picture, and at which side. */
import { Draw3D, Three } from "@arcadekit/three"
import { Effect, Layer, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Node2D, Node3D, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Audio } from "arcadekit/audio"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Quat, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"

const size = [400, 200] as const
const box = <A>(value: A) => {
  const held = { now: value }
  return Object.assign(held, { get: Effect.sync(() => held.now) })
}
const sound = (name: string) => Asset.sound(`/${name}.ogg`)
const hum = (from: Audio.Point, name = "hum") => Audio.Sound.add(name, { clip: sound(name), loop: true, from })
/** What each sound sounds like now. One without a voice is not in it. */
type Look = Extract<Audio.Trace, { readonly _tag: "Look" }>["look"]
type Now = ReadonlyMap<string, Look>
interface Scene {
  readonly tick: (times?: number) => Effect.Effect<Now, never, Scope.Scope>
  readonly paint: () => void
  readonly heard: readonly Audio.Trace[]
}
/** Show a page on a surface of 400 by 200, and listen to it. */
const listen = (make: Effect.Effect<unknown, never, any>, test: (scene: Scene) => Effect.Effect<unknown, never, Audio.Mixer | Scope.Scope>,
  shown = true) => {
  const heard: Audio.Trace[] = [], playing = new Map<number, string>(), now = new Map<string, Look>()
  const trace = (event: Audio.Trace) => {
    heard.push(event)
    if (event._tag === "Start") playing.set(event.id, event.url.slice(1, -4))
    if (event._tag === "Start" || event._tag === "Look") now.set(playing.get(event.id)!, event.look)
    if (event._tag === "Stop" || event._tag === "End") now.delete(playing.get(event.id)!)
  }
  class Page extends Node.Service<Page>()("Page", { make: Effect.asVoid(make) as Effect.Effect<void, never, Audio.Mixer> }) {}
  const layers = Layer.mergeAll(Canvas.layer, Three.layer, Input.layer(), Audio.silent({ trace }))
  return Effect.runPromise(Effect.gen(function*() {
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view)
    const paint = () => void story.paint(view, { alpha: 1 })
    // The size of a surface is known once it was drawn.
    if (shown) paint()
    yield* test({ heard, paint, tick: (times = 1) => Effect.as(Effect.orDie(Effect.repeat(story.tick(), { times: times - 1 })), now) })
  }).pipe(Effect.scoped, Effect.provide(layers)) as Effect.Effect<void>)
}
const is = (near: number, pan: number) => ({ near: expect.closeTo(near, 6), pan: expect.closeTo(pan, 6) })
const turned = (radians: number) => Quat.make(0, Math.sin(radians / 2), 0, Math.cos(radians / 2))

describe("the way to the ears", () => {
  it("leaves all of a sound up to `near`, and half of it at twice as far", () => {
    const at = box<Node2D.At>({ x: 0, y: 0 })
    return listen(Effect.gen(function*() {
      yield* Audio.ears2D
      yield* Node.box("Source", Node2D.bind(at.get), hum(Audio.point2D({ near: 100 })))
    }), ({ tick }) => Effect.gen(function*() {
      for (const [x, y, near, pan] of [
        [0, 0, 1, 0], [50, 0, 1, 0.5], [-100, 0, 1, -1], [200, 0, 0.5, 1], [0, 400, 0.25, 0], [-300, 400, 0.2, -0.6]
      ] as const) {
        at.now = { x, y }
        expect((yield* tick()).get("hum")).toMatchObject(is(near, pan))
      }
    }))
  })

  it("begins where a node that is scaled is drawn, and a mirrored one has its places on the other side", () => {
    let scale: Draw2D.Item["scale"] & object = { x: -1, y: 1 }
    return listen(Effect.gen(function*() {
      yield* Audio.ears2D
      yield* Node.box("Fighter", Draw2D.item({ scale: Effect.sync(() => scale) }), Effect.gen(function*() {
        yield* Node.box("Horn", Node2D.place({ x: 50, y: 0 }), hum(Audio.point2D({ near: 100 })))
        yield* hum(Audio.point2D({ near: 100, at: { x: 200, y: 0 } }), "bell")
      }))
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(1, -0.5))
      expect((yield* tick()).get("bell")).toMatchObject(is(0.5, -1))
      scale = { x: 2, y: 1 }
      expect((yield* tick()).get("hum")).toMatchObject(is(1, 1))
      expect((yield* tick()).get("bell")).toMatchObject(is(0.25, 1))
    }))
  })

  it("ends at `far`, where a sound has no voice and goes on without one", () => {
    const at = box<Node2D.At | undefined>({ x: 0, y: 0 })
    return listen(Effect.gen(function*() {
      yield* Audio.ears2D
      yield* Node.box("Source", Node2D.bind(at.get), hum(Audio.point2D({ near: 100, far: 500 })))
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick(10)
      const inPlace = () => {
        const [first, ...later] = heard.filter((it): it is Extract<Audio.Trace, { _tag: "Start" }> => it._tag === "Start")
        for (const { at, offset } of later) expect(offset).toBeCloseTo((at - first!.at) % 1, 5)
        return later.length
      }
      // Out of reach, and then nowhere at all.
      for (const [i, away] of [{ x: 500, y: 0 }, undefined].entries()) {
        at.now = away
        yield* tick(24)
        expect((yield* Audio.stats).voices).toBe(0)
        at.now = { x: 300, y: 0 }
        // A third is left at three times as far, and half of that because half of the way to `far` is gone.
        expect((yield* tick()).get("hum")).toMatchObject(is(1 / 3 * (200 / 400), 1))
        expect(inPlace()).toBe(i + 1)
      }
    }))
  })

  it("is that of a shot when it is told, and takes no voice where nobody hears it", () => {
    const at = box<Node2D.At | undefined>({ x: 200, y: 0 }), starts: Look[] = []
    return listen(Effect.gen(function*() {
      const now = yield* Node.signal()
      yield* Node.process(now.emit())
      yield* Audio.ears2D
      yield* Node.box("Source", Effect.gen(function*() {
        yield* Node2D.bind(at.get)
        yield* Audio.cue(now, sound("shot"), { from: Audio.point2D({ near: 100, far: 500 }) })
        yield* Audio.cue(now, sound("asked"), () => ({ from: Audio.point2D({ near: 100, far: 500, at: { x: 0, y: 50 } }) }))
      }), Effect.void)
    }), ({ tick, heard }) => Effect.gen(function*() {
      yield* tick()
      starts.push(...heard.flatMap(it => it._tag === "Start" ? [it.look] : []))
      const away = Math.hypot(200, 50)
      expect(starts).toMatchObject([is(1 / 2 * (300 / 400), 1), is(100 / away * (500 - away) / 400, 200 / away)])
      const { length } = heard
      for (const nowhere of [{ x: 500, y: 0 }, undefined]) {
        at.now = nowhere
        yield* tick(3)
        expect(heard).toHaveLength(length)
      }
      expect((yield* Audio.stats).voices).toBe(2)
    }))
  })

  it("is asked in space as well, for a shot whose node goes with what it says", () => {
    return listen(Effect.gen(function*() {
      const last = yield* Node.signal()
      const phase = yield* Mode.make<{ There: void; Gone: void }>()("Phase", "There", () => ({
        There: Node.box("Source", Effect.andThen(Node3D.place({ x: 4, y: 0, z: 0 }), Audio.cue(last, sound("pop"), () => ({ from: Audio.point3D() }))), Effect.void),
        Gone: Effect.void
      }))
      yield* Node.after("50 millis", Effect.andThen(phase.go("Gone"), last.emit()))
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick(10)).get("pop")).toMatchObject(is(1 / 4, 1))
    }))
  })

  it("matters to a shot that has a place, and not to one beside it that has none", () => {
    // As a camera that asks the browser for its window, in a test without one.
    const blind = Effect.sync((): number => { throw new Error("There is no window") })
    return listen(Effect.gen(function*() {
      const last = yield* Node.signal()
      const phase = yield* Mode.make<{ There: void; Gone: void }>()("Phase", "There", () => ({
        There: Effect.andThen(
          Node.box("Eye", Node3D.place({ x: 0, y: 0, z: 0 }), Draw3D.Camera.add("Camera", { lookAt: Effect.as(blind, [0, 0, 0] as const) })),
          Audio.cue(last, sound("pop"), () => ({ gain: 0.5 }))
        ),
        Gone: Effect.void
      }))
      yield* Node.after("50 millis", Effect.andThen(phase.go("Gone"), last.emit()))
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick(10)).has("pop")).toBe(true)
    }), false)
  })

  it.each([[{ near: 0 }, "`near` is 0"], [{ near: NaN }, "`near` is NaN"], [{ near: 5, far: 5 }, "`far` is 5"], [{ far: 100 }, "`far` is 100"]])(
    "refuses %o", (reach, says) => { expect(() => Audio.point2D(reach)).toThrow(says) })
})

describe("the ears of the plane", () => {
  const source = (x: number, y: number) => Node.box("Source", Node2D.place({ x, y }), hum(Audio.point2D({ near: 100 })))

  it("are in the middle of what is seen, until a camera looks elsewhere", () => {
    const at = box<Node2D.At>({ x: 300, y: 100 })
    return Effect.runPromise(Effect.promise(() => listen(source(300, 100), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(1, 1))
    }))).pipe(Effect.andThen(Effect.promise(() => listen(Effect.gen(function*() {
      yield* source(300, 100)
      // How large the picture is changes nothing.
      yield* Node.box("Eye", Node2D.bind(at.get), Draw2D.Camera.add("Camera", { zoom: 3 }))
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(1, 0))
      at.now = { x: 500, y: 100 }
      expect((yield* tick()).get("hum")).toMatchObject(is(0.5, -1))
    }))))))
  })

  it("are upright with the picture, also at a node that turns", () => {
    const angle = box(Math.PI), turns = box(false)
    return listen(Effect.gen(function*() {
      yield* source(200, 0)
      yield* Node.box("Hero", Effect.andThen(Node2D.bind(Effect.map(angle.get, angle => ({ x: 0, y: 0, angle }))), Audio.ears2D),
        Draw2D.Camera.add("Camera", { turns: turns.get, offset: { x: 900, y: 0 } }))
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(0.5, 1))
      // Now the picture turns with the hero, so the source is seen at the left.
      turns.now = true
      expect((yield* tick()).get("hum")).toMatchObject(is(0.5, -1))
    }))
  })

  it("are at one node, which is the first that says so, and go with it", () => {
    const here = box(true)
    return listen(Effect.gen(function*() {
      yield* source(0, 0)
      yield* Node.box("One", Effect.andThen(Node2D.bind(Effect.map(here.get, here => here ? { x: 200, y: 0 } : undefined)), Audio.ears2D), Effect.void)
      yield* Node.box("Two", Effect.andThen(Node2D.place({ x: -400, y: 0 }), Audio.ears2D), Effect.void)
    }), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(0.5, -1))
      here.now = false
      expect((yield* tick()).get("hum")).toMatchObject(is(0.25, 1))
    }))
  })

  it("are back at the picture when their node is gone", () => {
    class Hero extends Node.Service<Hero>()("Hero", {
      make: Effect.all([Node2D.place({ x: 300, y: 100 }), Audio.ears2D, Node.after("50 millis", Node.free)], { discard: true })
    }) {}
    return listen(Effect.andThen(source(300, 100), Hero.add("Hero")), ({ tick }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(1, 0))
      expect((yield* tick(5)).get("hum")).toMatchObject(is(1, 1))
    }))
  })

  it("belong to one picture, and a layer or a part of the surface is another one", () => listen(Effect.gen(function*() {
    const second = Effect.andThen(Draw2D.viewport({ x: 300, y: 0, width: 100, height: 100 }), Audio.ears2D)
    yield* Node.box("Second", second, Node.box("Far", Node2D.place({ x: -200, y: 0 }), hum(Audio.point2D({ near: 100 }), "second")))
    yield* Node.box("Hero", Effect.andThen(Node2D.place({ x: -100, y: 0 }), Audio.ears2D), Effect.void)
    yield* source(100, 0)
    yield* Node.box("Map", Draw2D.viewport({ x: 0, y: 0, width: 100, height: 40 }),
      Node.box("Dot", Node2D.place({ x: 50, y: 220 }), hum(Audio.point2D({ near: 100 }), "dot")))
    yield* Node.box("Hud", Draw2D.layer, Node.box("Button", Node2D.place({ x: 300, y: 100 }), hum(Audio.point2D({ near: 100 }), "button")))
  }), ({ tick }) => Effect.gen(function*() {
    const now = yield* tick()
    expect(now.get("hum")).toMatchObject(is(0.5, 1))
    expect(now.get("second")).toMatchObject(is(0.5, -1))
    // Without a camera each is heard from its own middle.
    expect(now.get("dot")).toMatchObject(is(0.5, 0))
    expect(now.get("button")).toMatchObject(is(1, 1))
  })))
})

describe("the ears of a space", () => {
  /** Circles around the origin and looks at it, as the camera of the design does. */
  it("move and turn with the camera, and nobody moves a sound", () => {
    const angle = box(0), z = box(0)
    return listen(Effect.gen(function*() {
      yield* Node.box("Kart", Node3D.bind(Effect.map(z.get, z => ({ x: 0, y: 0, z }))),
        hum(Audio.point3D({ near: 2, at: { x: 0, y: 0, z: 1 } })))
      yield* Node.box("Crane",
        Node3D.bind(Effect.map(angle.get, angle => ({ x: 10 * Math.sin(angle), y: 0, z: 10 * Math.cos(angle) }))),
        Draw3D.Camera.add("Camera", { lookAt: [0, 0, 0] }))
    }), ({ tick }) => Effect.gen(function*() {
      // The exhaust is 9 in front of it.
      expect((yield* tick()).get("hum")).toMatchObject(is(2 / 9, 0))
      z.now = -5
      expect((yield* tick()).get("hum")).toMatchObject(is(2 / 14, 0))
      // From the right side of the track, what is at -z is at the right.
      angle.now = Math.PI / 2
      expect((yield* tick()).get("hum")).toMatchObject(is(2 / Math.hypot(10, 4), 4 / Math.hypot(10, 4)))
      // From the other side of the track, at the left.
      angle.now = -Math.PI / 2
      expect((yield* tick()).get("hum")).toMatchObject(is(2 / Math.hypot(10, 4), -4 / Math.hypot(10, 4)))
    }))
  })

  it("are those of the camera that is current, where it is when it comes after its node", () => {
    let other!: Effect.Success<ReturnType<typeof Draw3D.Camera.add>>
    const x = box(0)
    return listen(Effect.gen(function*() {
      yield* hum(Audio.point3D())
      yield* Node.box("First", Node3D.place({ x: 4, y: 0, z: 0 }), Draw3D.Camera.add("Camera", {}))
      yield* Node.box("Second", Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 8 }))),
        Effect.map(Draw3D.Camera.add("Camera", { smoothing: "1 second" }), camera => { other = camera }))
    }), ({ tick, paint }) => Effect.gen(function*() {
      expect((yield* tick()).get("hum")).toMatchObject(is(1 / 4, -1))
      yield* other.makeCurrent
      expect((yield* tick()).get("hum")).toMatchObject(is(1 / 8, 0))
      paint()
      yield* tick(2)
      x.now = 100
      // It has gone a small part of the way by then, and its node all of it.
      const { pan } = (yield* tick(3)).get("hum")!
      expect(pan).toBeLessThan(0)
      expect(pan).toBeGreaterThan(-0.9)
    }))
  })

  it("can be those of a node of the game, and turn with it", () => {
    const rotation = box(turned(0))
    class Driver extends Node.Service<Driver>()("Driver", {
      make: Effect.gen(function*() {
        const place = yield* Node3D.place({ x: 0, y: 0, z: 0 })
        yield* Node.process(Effect.suspend(() => place.update(at => ({ ...at, x: at.x + 1, rotation: rotation.now }))))
      })
    }) {}
    class DriverView extends Node.Service<DriverView>()("DriverView", { make: (_: Node.Observed<typeof Driver>) => Audio.ears3D }) {}
    return listen(Effect.gen(function*() {
      const match = yield* Session.add("Race", Node.simulation(Driver))
      yield* Node.follow(Driver, DriverView, { in: match })
      yield* Node.box("Bell", Node3D.place({ x: 20, y: 0, z: 0 }), hum(Audio.point3D()))
      yield* Draw3D.Camera.add("Camera", { lookAt: [0, 0, -1] })
    }), ({ tick }) => Effect.gen(function*() {
      const [before, after] = [(yield* tick()).get("hum")!, (yield* tick()).get("hum")!]
      expect(before.pan).toBeCloseTo(1, 6)
      expect(1 / before.near - 1 / after.near).toBeCloseTo(1, 6)
      rotation.now = turned(Math.PI)
      expect((yield* tick()).get("hum")!.pan).toBeCloseTo(-1, 6)
    }))
  })

  it("ask the camera, and leave what it answers as the player saw it", () => {
    const x = box(0), asked: Vec3.Vec3[] = []
    return listen(Effect.gen(function*() {
      yield* hum(Audio.point3D())
      const { pose } = yield* Node.box("Eye", Node3D.bind(Effect.map(x.get, x => ({ x, y: 0, z: 1 }))), Draw3D.Camera.add("Camera", {}))
      yield* Node.process(Effect.map(pose, ({ x, y, z }) => void asked.push(Vec3.make(x, y, z))))
    }), ({ tick, paint }) => Effect.gen(function*() {
      yield* tick()
      paint()
      x.now = 5
      expect((yield* tick(2)).get("hum")!.pan).toBeLessThan(-0.9)
      expect(asked.at(-1)!.x).toBe(0)
      paint()
      yield* tick()
      expect(asked.at(-1)!.x).toBe(5)
    }))
  })
})
