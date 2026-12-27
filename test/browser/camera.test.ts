/** A camera on every renderer: the same picture, and a point that it names is where that point is seen. */
import { expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as T from "three"
import { Input, Node, Node2D, Node3D, Seat } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Bounds2, Bounds3, Quat, Vec2, Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { mouse, touch } from "../../packages/arcadekit/test/controls.ts"
import { apart, type Pixels, pixels, size } from "../../packages/arcadekit/test/draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"
import { guard } from "../../packages/arcadekit/test/browser/guard.ts"

guard()

const [width, height] = size, lit = ({ data }: Pixels) => data.some((n, i) => i % 4 < 3 && n > 0)
/** The middle of what is magenta. */
function middle({ data }: Pixels) {
  let x = 0, y = 0, all = 0
  for (let i = 0; i < width * height; i++) {
    const on = Math.max(0, Math.min(data[4 * i]!, data[4 * i + 2]!) - data[4 * i + 1]!)
    if (on < 100) continue
    x += on * (i % width + 0.5)
    y += on * (Math.floor(i / width) + 0.5)
    all += on
  }
  if (!all) throw new Error("There is no mark")
  return Vec2.make(x / all, y / all)
}

/** A page after nine ticks, between that one and the one before it. */
const shown = <R>(root: Browser.Root<R>) => Effect.gen(function*() {
  const element = yield* stage, handle = yield* Browser.attach(root, element)
  yield* presentUntil(handle, () => lit(pixels(element)))
  for (let i = 0; i < 9; i++) yield* handle.tick
  const failed = handle.draw({ alpha: 0.37, dropped: 0, backlog: 0 }, 0)
  if (failed) throw failed
  return pixels(element)
})

const limits = Bounds2.make(Vec2.zero, Vec2.make(400, 300))
interface Bounded {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}
interface Shot {
  readonly look: Parameters<typeof Draw2D.Camera.add>[1]
  readonly from: Node2D.At
  readonly go: Vec2.Vec2
  readonly shake?: boolean
  readonly box?: Bounded
}
const shots: Record<string, Shot> = {
  "zoomed in": { look: { zoom: 2.5 }, from: { x: 200, y: 150 }, go: Vec2.make(1.7, 0.6) },
  "at a limit": { look: { zoom: 1.5, limits }, from: { x: 360, y: 280 }, go: Vec2.make(1, 0.4) },
  shaking: { look: { zoom: 2 }, from: { x: 200, y: 150 }, go: Vec2.zero, shake: true },
  "smooth, with margins and an offset": {
    look: { zoom: 1.5, limits, smoothing: "200 millis", drag: 0.2, offset: Vec2.make(12, -9) }, from: { x: 150, y: 150 }, go: Vec2.make(3, 1)
  },
  turned: { look: { zoom: 2, limits, turns: true }, from: { x: 200, y: 150, angle: 0.5 }, go: Vec2.one },
  "all of it at once, on a part of the surface": {
    look: { zoom: 1.7, limits, smoothing: "125 millis", drag: 0.1, offset: Vec2.make(5, 5), turns: true },
    box: { x: 20, y: 30, width: 120, height: 90 }, from: { x: 370, y: 260, angle: -0.3 }, go: Vec2.make(2, 1), shake: true
  }
}
const renderers: Record<string, Layer.Layer<Draw2D.Renderer2D>> = {
  pixi: Pixi.configure({ antialias: true }).layer, vgpu: Vgpu.configure({ antialias: true }).layer, gpu: Gpu.layer
}
const filmed = ({ look, from, go, shake, box }: Shot, renderer: Layer.Layer<Draw2D.Renderer2D>) => Effect.scoped(Effect.gen(function*() {
  let camera!: typeof Draw2D.Camera.Service
  const mark = Vec2.make(from.x + 8 * go.x + (box ? -6 : 14), from.y + 8 * go.y - 8)
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.gen(function*() {
      const at = yield* Node2D.place(from)
      yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + go.x, y: pose.y + go.y })))
      camera = yield* Draw2D.Camera.add("Camera", look)
      if (shake) yield* Node.after("100 millis", camera.shake({ amplitude: 14, duration: "500 millis" }))
    })
  }) {}
  class World extends Node.Service<World>()("World", {
    make: Effect.gen(function*() {
      if (box) yield* Draw2D.viewport(box)
      yield* Draw2D.Rect.add("Ground", { x: 0, y: 0, width: 400, height: 300, fill: "#264" })
      for (let i = 0; i < 80; i++) {
        const x = i % 10, y = Math.floor(i / 10)
        if ((x + y) % 2) yield* Draw2D.Rect.add(`Tile${i}`, { x: 40 * x, y: 40 * y, width: 40, height: 40, fill: "#385" })
      }
      yield* Draw2D.Circle.add("Mark", { x: mark.x, y: mark.y, radius: 6, fill: "#f0f" })
      yield* Eye.add("Eye")
    })
  }) {}
  const picture = yield* shown(Browser.surface(World, { size })), seen = middle(picture)
  return {
    picture, beside: Vec2.distance(seen, yield* camera.worldToScreen(mark)), past: Vec2.distance(yield* camera.screenToWorld(seen), mark)
  }
})).pipe(Effect.provide(Layer.merge(services, renderer)))

it.live.each(Object.keys(shots))("the camera of the plane, %s", name => Effect.gen(function*() {
  const canvas = yield* filmed(shots[name]!, Canvas.layer)
  for (const [by, one] of [["canvas", canvas] as const, ...(yield* Effect.forEach(
    Object.entries(renderers), ([by, layer]) => Effect.map(filmed(shots[name]!, layer), one => [by, one] as const)
  ))]) {
    expect(one.beside, by).toBeLessThan(0.35)
    expect(one.past, by).toBeLessThan(0.35)
    expect(apart(canvas.picture, one.picture).other, by).toBeLessThan(0.0005)
  }
}) as Effect.Effect<void>)

const views: Record<string, Parameters<typeof Draw3D.Camera.add>[1]> = {
  "with perspective": {},
  "with an offset": { offset: Vec2.make(0.5, -0.3), near: 0.5, far: 30 },
  "without perspective, and smooth": { projection: "orthographic", height: 8, smoothing: "160 millis" },
  "that looks at a point": { lookAt: [1, 0.5, 0], fov: 35 }
}
it.live.each(Object.keys(views).flatMap(name => [[name, false], [name, true]] as const))("a camera in space %s, shaking: %s", ([name, shake]) =>
  Effect.scoped(Effect.gen(function*() {
    let camera!: typeof Draw3D.Camera.Service, native!: T.Camera
    const mark = Vec3.make(1.2, 0.8, -0.5)
    class Eye extends Node.Service<Eye>()("Eye", {
      make: Effect.gen(function*() {
        const at = yield* Node3D.place({ x: 0, y: 0.5, z: 7, rotation: Quat.fromEuler(Vec3.make(-0.05, 0.1, 0.2)) })
        yield* Node.process(at.update(pose => ({ ...pose, x: pose.x + 0.05 })))
        camera = yield* Draw3D.Camera.add("Camera", views[name]!)
        if (shake) yield* Node.after("100 millis", camera.shake({ amplitude: 14, duration: "500 millis" }))
      })
    }) {}
    class World extends Node.Service<World>()("World", {
      make: Effect.gen(function*() {
        yield* Draw3D.Sphere.add("Mark", { position: Vec3.toTuple(mark), scale: 0.15, color: 0xff00ff })
        yield* Eye.add("Eye")
      })
    }) {}
    const { layer } = Three.configure({ antialias: true, preserveDrawingBuffer: true, beforeRender: (_, camera) => { native = camera } })
    const seen = middle(yield* Effect.provide(shown(Browser.surface(World, { size })), layer))
    const says = (yield* camera.worldToScreen(mark))!, { origin, direction } = yield* camera.ray(seen)
    expect(Vec2.distance(seen, says)).toBeLessThan(0.6)
    const along = Vec3.dot(Vec3.subtract(mark, origin), direction)
    expect(Vec3.distance(Vec3.add(origin, Vec3.scale(direction, along)), mark)).toBeLessThan(0.03)

    // What Three.js draws with has the same numbers, for any point in sight.
    native.updateMatrixWorld()
    const sight = yield* camera.frustum, theirs = new T.Frustum().setFromProjectionMatrix(
      new T.Matrix4().multiplyMatrices(native.projectionMatrix, native.matrixWorldInverse))
    const pose = yield* camera.pose, ahead = Quat.rotate(pose.rotation, Vec3.make(0, 0, -1))
    let inside = 0
    for (let i = 0; i < 400; i++) {
      const point = Vec3.make(i * 7 % 19 - 9, i * 5 % 17 - 8, i * 3 % 41 - 30), ball = new T.Sphere(new T.Vector3(...Vec3.toTuple(point)), 0.4)
      const box = Bounds3.make(Vec3.subtract(point, Vec3.one), Vec3.add(point, Vec3.one))
      expect(sight.sphere(point, 0.4)).toBe(theirs.intersectsSphere(ball))
      expect(sight.box(box)).toBe(theirs.intersectsBox(new T.Box3(
        new T.Vector3(...Vec3.toTuple(box.min)), new T.Vector3(...Vec3.toTuple(box.max)))))
      if (!sight.sphere(point)) continue
      inside++
      const { x, y } = new T.Vector3(...Vec3.toTuple(point)).project(native), at = (yield* camera.worldToScreen(point))!
      expect(at.x).toBeCloseTo((x + 1) / 2 * width, 6)
      expect(at.y).toBeCloseTo((1 - y) / 2 * height, 6)
      const back = yield* camera.screenToWorld(at, Vec3.dot(Vec3.subtract(point, pose), ahead))
      expect(Vec3.distance(back, point)).toBeLessThan(1e-9)
    }
    expect(inside).toBeGreaterThan(5)
    expect(yield* camera.worldToScreen(Vec3.add(pose, Vec3.scale(ahead, -3)))).toBeUndefined()
  }).pipe(Effect.provide(services))) as Effect.Effect<void>)

it.live("smoothing, margins, a limit and a shake end in the same place at any rate of the display", () => Effect.gen(function*() {
  const all = new Map<string, readonly string[]>()
  for (const [name, gaps] of Object.entries({
    "30 Hz": [1 / 30], "60 Hz": [1 / 60], "144 Hz": [1 / 144], uneven: [1 / 144, 1 / 30, 1 / 90, 1 / 20]
  })) {
    yield* Effect.scoped(Effect.gen(function*() {
      let camera!: typeof Draw2D.Camera.Service, ticks = 0
      class Eye extends Node.Service<Eye>()("Eye", {
        make: Effect.gen(function*() {
          const place = yield* Node2D.place({ x: 100, y: 200 })
          yield* Node.process(Effect.suspend(() => {
            const step = ++ticks < 60 ? 5 : ticks < 84 ? -5 : 0
            return place.update(pose => ({ ...pose, x: pose.x + step }))
          }))
          camera = yield* Draw2D.Camera.add("Camera", {
            zoom: 1.5, smoothing: "200 millis", drag: 0.2, limits: Bounds2.make(Vec2.zero, Vec2.make(420, 400))
          })
          yield* Node.after("500 millis", camera.shake({ amplitude: 10, duration: "700 millis" }))
        })
      }) {}
      const handle = yield* Browser.attach(Browser.surface(Eye, { size }), yield* stage), told: string[] = []
      /** The page at a time, as the loop of the browser draws it. */
      const show = Effect.fnUntraced(function*(time: number) {
        const need = Math.floor(time * 60 + 1e-6) + 1
        while (ticks < need) yield* handle.tick
        const failed = handle.draw({ alpha: Math.max(0, time * 60 + 1 - need), dropped: 0, backlog: 0 }, 0)
        if (failed) throw failed
      })
      present(handle)
      let time = 0, frames = 0
      for (const ask of [0.5, 1, 1.4, 1.6, 3]) {
        for (let next = time; next <= ask - 1e-9; next += gaps[frames++ % gaps.length]!) yield* show(time = next)
        yield* show(ask)
        const { x } = yield* camera.pose, on = yield* camera.worldToScreen(Vec2.make(300, 200))
        told.push(...[x, on.x, on.y].map(n => n.toFixed(6)))
      }
      all.set(name, told)
    })).pipe(Effect.provide(Layer.merge(services, Canvas.layer)))
  }
  for (const told of all.values()) expect(told).toEqual(all.get("60 Hz"))
}) as Effect.Effect<void>)

const Pad = Input.actions("Taps", { Tap: Input.button() })
it.live("a tap counts on the picture that it is on", () => Effect.gen(function*() {
  const heard: string[] = []
  class Eye extends Node.Service<Eye>()("Eye", {
    make: Effect.fnUntraced(function*({ name, x, zoom }: { readonly name: string; readonly x: number; readonly zoom: number }) {
      yield* Node2D.place({ x, y: 50 })
      const camera = yield* Draw2D.Camera.add("Camera", { zoom })
      yield* Node.connect(Seat.anyone.pressed(Pad.Tap), Effect.fnUntraced(function*() {
        const at = yield* Browser.pointer
        if (at) heard.push(`${name} ${Vec2.toTuple(yield* camera.screenToWorld(at)).map(n => n.toFixed(1))}`)
      }))
    })
  }) {}
  class Left extends Node.Service<Left>()("Left", {
    make: Effect.gen(function*() {
      yield* Draw2D.Rect.add("Ground", { x: 0, y: 0, width: 999, height: 100, fill: "teal" })
      yield* Eye.add("Eye", { name: "left", x: 100, zoom: 1 })
    })
  }) {}
  const halves = ["near", "far"].map((name, i) => Node.box(name, Draw2D.viewport({ x: 100 * i, y: 0, width: 100, height: 100 }), Effect.all([
    Draw2D.Rect.add("Ground", { x: 0, y: 0, width: 999, height: 100, fill: "tomato" }), Eye.add("Eye", { name, x: 500, zoom: 2 })
  ])))
  class Right extends Node.Service<Right>()("Right", { make: Effect.asVoid(Effect.all(halves)) }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      yield* Left.add("Left")
      yield* Right.add("Right")
    })
  }) {}
  const left = Browser.surface(Left, { size: [200, 100] }), right = Browser.surface(Right, { size: [200, 100] })
  const View = Browser.node(Page, h => h.div.attr("style", "display:flex;width:400px").children(...h.nodes(left, right)))
  const element = yield* stage
  element.style.cssText = "position:fixed;left:0;top:0;width:400px;height:100px"
  const handle = yield* Browser.attach(View, element)
  yield* presentUntil(handle, () => element.querySelectorAll("canvas").length === 2)
  yield* handle.tick
  present(handle)
  const said = () => heard.splice(0).join(" and ")
  const click = Effect.fnUntraced(function*(x: number) {
    yield* mouse("mousePressed", x, 40, 1)
    yield* handle.tick
    yield* mouse("mouseReleased", x, 40)
    yield* handle.tick
    return said()
  })
  expect(yield* click(150)).toBe("left 150.0,40.0")
  expect(yield* click(220)).toBe("near 485.0,45.0")
  expect(yield* click(380)).toBe("far 515.0,45.0")
  // A tap that is over before the next tick.
  yield* touch("touchStart", { id: 1, x: 220, y: 60 })
  yield* touch("touchEnd")
  yield* handle.tick
  expect(said()).toBe("near 485.0,55.0")
  yield* handle.tick
  // A finger, while the mouse rests on the other surface.
  yield* touch("touchStart", { id: 1, x: 120, y: 60 })
  yield* handle.tick
  expect(said()).toBe("left 120.0,60.0")
  yield* touch("touchEnd")
}).pipe(Effect.scoped, Effect.provide(Layer.mergeAll(services, Canvas.layer, Input.layer(Input.bind(Pad, { Tap: [Input.pointerDown()] }))))) as Effect.Effect<void>)
