/** Nodes that draw themselves look the same with `@arcadekit/gpu` as on a canvas, also over a world. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import { Node, Node2D, Node3D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { compared, names, pixels, size, tiles } from "../../../arcadekit/test/draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { census, devices } from "./gpu-pictures.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

it.live.each(names)("draws %s as a canvas does", name => compared(name, Gpu.layer).pipe(Effect.map(({ other, drawn }) => {
  expect(drawn).toBeGreaterThan(0.05)
  expect(other).toBeLessThan(0.0005)
})))

const red = [255, 0, 0], lime = [0, 255, 0], blue = [0, 0, 255], white = [255, 255, 255], black = [0, 0, 0]
const page = (make: Effect.Effect<any, never, any>) => class Page extends Node.Service<Page>()("Page", { make: () => make }) {}
const opened = (view: unknown, layer: Layer.Layer<any> = Gpu.layer) => Effect.gen(function*() {
  const element = yield* stage
  const handle = (yield* Effect.provide(Browser.attach(view as any, element) as any, layer)) as Browser.Handle<unknown, never>
  yield* presentUntil(handle, () => pixels(element).data.some((n, i) => i % 4 < 3 && n > 0))
  return { element, handle, at: (x: number, y: number) => pixels(element).at(x, y) }
})
const inBrowser = <A>(effect: Effect.Effect<A, any, any>) => effect.pipe(Effect.scoped, Effect.provide(services)) as Effect.Effect<A>

// ---- Over a world

const world = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), cubes: Gpu.list({ at: "vec3f", color: "color" }) })
const cubes = Gpu.thing({ each: world.cubes, shape: Gpu.box(4), color: ({ each }) => Gpu.wgsl`${each.color}` })
const picture = Gpu.picture({ given: world, sees: { camera: [cubes] }, show: world.camera })
const ahead = { eye: [0, 0, 10], target: [0, 0, 0], near: 1, far: 100, projection: { kind: "orthographic", height: 8 } } as const

/** A cube in space with a node of the plane in it, 4 units large of 8 that are seen. */
const Cube = (hud: Effect.Effect<any, never, any>) => {
  const Hud = page(hud)
  return class Cube extends Node.Service<Cube>()("Cube", {
    make: Effect.fnUntraced(function*() {
      yield* Node3D.place({ x: 2, y: 1, z: 3 })
      yield* Gpu.row(world.cubes, { at: [-2, -1, 0], color: 0xff0000 })
      yield* Hud.add("Hud")
    })
  }) {}
}
const over = (hud: Effect.Effect<any, never, any>, load = Gpu.load) => Effect.map(load(picture), loaded => {
  const Thing = Cube(hud)
  return Browser.surface(page(Effect.gen(function*() {
    yield* Gpu.show(loaded, { camera: ahead, cubes: Gpu.fromNodes })
    yield* Thing.add("Cube")
  })), { size })
})

it.live("draws a layer over a world on one canvas, where nothing in space moves it", () => inBrowser(Effect.gen(function*() {
  let x = 0
  const view = yield* over(Effect.gen(function*() {
    yield* Draw2D.layer
    yield* Draw2D.Rect.add("Bar", { x: Effect.sync(() => x), y: 0, width: 200, height: 20, fill: "lime" })
    yield* Draw2D.Rect.add("Glass", { x: 80, y: 60, width: 40, height: 20, fill: "white", opacity: 0.5 })
    const Mark = page(Effect.andThen(Node2D.place({ x: 100, y: 100 }), Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 6, fill: "blue" })))
    yield* Mark.add("Mark")
  }))
  const { at, element, handle } = yield* opened(view)
  expect(element.querySelectorAll("canvas")).toHaveLength(1)
  expect([at(10, 10), at(100, 90), at(100, 100), at(10, 80)]).toEqual([lime, red, blue, black])
  // Half of white over red is what a canvas makes of it, and not half as much light.
  expect(at(100, 70).map((n, i) => Math.abs(n - [255, 128, 128][i]!) <= 1)).toEqual([true, true, true])
  // Only the plane changes, and the world below is still there.
  x = 100
  present(handle)
  expect([at(10, 10), at(150, 10), at(100, 90)]).toEqual([black, lime, red])
})))

it.live("draws a layer of the plane below what follows a game in space", () => inBrowser(Effect.gen(function*() {
  class Ship extends Node.Service<Ship>()("Ship", {
    make: Effect.fnUntraced(function*() {
      yield* Node3D.place({ x: 50, y: 50, z: 50 })
      return { fuel: Effect.succeed(30) }
    })
  }) {}
  class Fuel extends Node.Service<Fuel>()("Fuel", {
    make: Effect.fnUntraced(function*(ship: Node.Observed<typeof Ship>) {
      yield* Draw2D.layer
      yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, width: ship.fuel, height: 10, fill: "lime" })
      const sparks = yield* Draw2D.Particles.add("Sparks", { capacity: 9, lifetime: [900, 900], speed: [0, 0], size: [10, 10], opacity: [1, 1], colors: [0x0000ff] })
      yield* sparks.burst(1, { x: 100, y: 80 })
    })
  }) {}
  const { at, handle } = yield* opened(Browser.surface(page(Effect.gen(function*() {
    const match = yield* Session.add("Match", Node.simulation(Ship))
    yield* Node.follow(Ship, Fuel, { in: match })
  })), { size }))
  for (let i = 0; i < 3; i++) yield* handle.tick
  present(handle)
  expect([at(5, 5), at(28, 5), at(32, 5), at(100, 80)]).toEqual([lime, lime, black, blue])
})))

it.live("draws the plane over a world without a layer, and a world below a node with one", () => inBrowser(Effect.gen(function*() {
  const bar = Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 200, height: 20, fill: "lime" })
  const flat = yield* opened(yield* over(bar))
  expect(flat.element.querySelectorAll("canvas")).toHaveLength(1)
  expect([flat.at(10, 10), flat.at(100, 90)]).toEqual([lime, red])
  // The layer is one of the plane, and what its node says of the world is no part of that.
  const both = yield* opened(yield* over(Effect.andThen(Draw2D.layer, Effect.andThen(Gpu.row(world.cubes, { at: [0, 0, 0], color: 0xff }), bar))))
  expect([both.at(10, 10), both.at(150, 60)]).toEqual([lime, blue])
})))

it.live("leaves the plane to another renderer, whose canvas lies over the world", () => inBrowser(Effect.gen(function*() {
  const bar = Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 200, height: 20, fill: "lime" })
  // The last layer of a program wins.
  const { element, handle } = yield* opened(yield* over(bar), Layer.merge(Gpu.layer, Canvas.layer))
  yield* presentUntil(handle, () => element.querySelectorAll("canvas").length === 2)
  present(handle)
  const [below, above] = [...element.querySelectorAll("canvas")]
  expect(below!.getContext("webgpu")).toBeInstanceOf(GPUCanvasContext)
  expect([...above!.getContext("2d")!.getImageData(10, 10, 1, 1).data]).toEqual([0, 255, 0, 255])
  expect([...above!.getContext("2d")!.getImageData(100, 90, 1, 1).data]).toEqual([0, 0, 0, 0])
})))

it.live("lets the page show through where nothing covers it", () => inBrowser(Effect.gen(function*() {
  const glass = Draw2D.Rect.add("Glass", { x: 80, y: 0, width: 60, height: 160, fill: "white", opacity: 0.5 })
  const { layer, load } = Gpu.configure({ background: "transparent" })
  const seen = (view: unknown) => Effect.gen(function*() {
    const { element, handle } = yield* opened(view, layer), copy = new OffscreenCanvas(...size), ctx = copy.getContext("2d")!
    present(handle)
    ctx.drawImage(element.querySelector("canvas")!, 0, 0)
    // Bare, glass alone, the cube alone, and glass over the cube.
    return [[10, 10], [100, 10], [70, 80], [100, 80]].map(([x, y]) => [...ctx.getImageData(x!, y!, 1, 1).data])
  })
  const close = (color: readonly number[]) => color.map(n => expect.closeTo(n, -0.4))
  const bare = [0, 0, 0, 0], half = close([255, 255, 255, 128])
  expect(yield* seen(yield* over(glass, load))).toEqual([bare, half, [255, 0, 0, 255], close([255, 128, 128, 255])])
  // Without a world, the plane is all there is.
  expect(yield* seen(Browser.surface(page(glass), { size }))).toEqual([bare, half, bare, half])
})))

// ---- What it keeps

it.live("uploads and draws only what has changed, and keeps nothing that is gone", () => inBrowser(Effect.gen(function*() {
  const all = census(), submits = vi.spyOn(GPUQueue.prototype, "submit"), uploads = vi.spyOn(GPUQueue.prototype, "copyExternalImageToTexture")
  const still = yield* Effect.promise(() => createImageBitmap(tiles())), sheet = tiles()
  let label = "Ada", moving = false, shows = true
  const visible = Effect.sync(() => shows)
  const { handle, at } = yield* opened(Browser.surface(page(Effect.gen(function*() {
    yield* Draw2D.Image.add("Still", { x: 0, y: 0, width: 16, height: 16, image: still, visible })
    yield* Draw2D.Circle.add("Dot", { x: 100, y: 100, radius: 4, fill: "red", visible })
    yield* Draw2D.Image.add("Again", { x: 40, y: 0, width: 16, height: 16, image: still, visible })
    yield* Draw2D.Text.add("Name", { x: 0, y: 60, value: Effect.sync(() => label), font: "12px serif", fill: "white", visible })
    yield* Draw2D.Image.add("Moving", { x: 80, y: 0, width: 16, height: 16, image: sheet, visible: Effect.sync(() => moving) })
  })), { size }))
  const count = (act: () => void) => {
    const before = [submits.mock.calls.length, uploads.mock.calls.length]
    act()
    present(handle)
    return [submits.mock.calls.length - before[0]!, uploads.mock.calls.length - before[1]!]
  }
  const passes = vi.spyOn(GPURenderPassEncoder.prototype, "draw")
  count(() => {})
  expect(count(() => {})).toEqual([0, 0])
  expect(passes).not.toHaveBeenCalled()
  expect(count(() => { label = "Bob" })[1]).toBe(1)
  // The same picture twice with a circle in between is one draw, and the text is another.
  expect(passes.mock.calls.map(([, instances]) => instances)).toEqual([3, 1])
  // A canvas can change at any time, so it is uploaded for every frame.
  count(() => { moving = true })
  const ctx = sheet.getContext("2d")!
  ctx.fillStyle = "white"
  expect(count(() => ctx.fillRect(0, 0, 16, 16))[1]).toBe(1)
  expect(at(84, 4)).toEqual(white)
  expect(count(() => { sheet.width = 4 })[1]).toBe(1)
  const { things } = all
  count(() => { shows = moving = false })
  count(() => {})
  expect(all.things).toBe(things - 3)
})))

it.live("draws hard pixels when it is asked to", () => inBrowser(Effect.gen(function*() {
  const colors = (pixelated: boolean) => Effect.gen(function*() {
    const { element } = yield* opened(
      Browser.surface(page(Draw2D.Image.add("Tiles", { x: 0, y: 0, width: 160, height: 160, image: tiles() })), { size }),
      Gpu.configure({ pixels: pixelated }).layer
    )
    const { data } = pixels(element)
    return new Set(Array.from({ length: data.length / 4 }, (_, i) => data.slice(4 * i, 4 * i + 3).join())).size
  })
  expect(yield* colors(true)).toBe(5)
  expect(yield* colors(false)).toBeGreaterThan(50)
})))

it.live("writes a text again when its font comes in, and draws all of it on the next device after a loss", () => inBrowser(Effect.gen(function*() {
  const opens = devices()
  const { element, handle } = yield* opened(Browser.surface(page(Effect.gen(function*() {
    yield* Draw2D.Text.add("Name", { x: 5, y: 100, value: "Wim", font: "60px LaterStill, monospace", fill: "white" })
  })), { size }))
  const lit = () => pixels(element).data.filter((n, i) => i % 4 === 0 && n > 128).length
  const before = lit(), face = new FontFace("LaterStill", "local('Liberation Serif Bold'), local('DejaVu Serif Bold'), local('Times New Roman Bold')")
  yield* Effect.acquireRelease(Effect.sync(() => document.fonts.add(face)), () => Effect.sync(() => { document.fonts.delete(face) }))
  yield* Effect.promise(() => face.load())
  yield* presentUntil(handle, () => lit() > before + 100)
  const after = lit(), first = opens[0]!
  first.destroy()
  yield* Effect.promise(() => first.lost)
  yield* presentUntil(handle, () => opens.length === 2)
  yield* presentUntil(handle, () => lit() === after)
})))

it.live("draws on a card without `indirect-first-instance`, also on the next device after a loss", () => inBrowser(Effect.gen(function*() {
  vi.spyOn(GPUAdapter.prototype, "features", "get").mockReturnValue(new Set() as never)
  const opens = devices()
  let x = 0
  const { at, handle } = yield* opened(Browser.surface(page(
    Draw2D.Rect.add("Bar", { x: Effect.sync(() => x), y: 0, width: 100, height: 160, fill: "lime" })
  ), { size }))
  expect([at(50, 80), at(150, 80)]).toEqual([lime, black])
  const first = opens[0]!
  first.destroy()
  yield* Effect.promise(() => first.lost)
  // It moves only now, so only the next device can show it there.
  x = 100
  yield* presentUntil(handle, () => at(150, 80)[1] === 255)
  expect([at(50, 80), at(150, 80)]).toEqual([black, lime])
  expect(opens.map(({ features }) => features.has("indirect-first-instance"))).toEqual([false, false])
})))

it.live("goes on after a loss when the game has caught that a picture is refused", () => inBrowser(Effect.gen(function*() {
  const opens = devices(), broken = Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(nothing)` })
  const refusal = yield* Effect.flip(Gpu.load(Gpu.picture({ given: world, sees: { camera: [broken] }, show: world.camera })))
  expect(refusal._tag).toBe("RendererUnavailable")
  let x = 0
  const { at, handle } = yield* opened(Browser.surface(page(
    Draw2D.Rect.add("Bar", { x: Effect.sync(() => x), y: 0, width: 100, height: 160, fill: "lime" })
  ), { size }))
  const first = opens[0]!
  first.destroy()
  yield* Effect.promise(() => first.lost)
  x = 100
  yield* presentUntil(handle, () => at(150, 80)[1] === 255)
  expect(opens).toHaveLength(2)
})))

it.live("does not take what a score costs for what the world costs", () => inBrowser(Effect.gen(function*() {
  let samples = 0, x = 0, turn = 0
  const rows = [[{ at: [0, 0, 0], color: 0xff0000 }], [{ at: [0, 0, 0], color: 0x0000ff }]] as const
  const renderer = Gpu.configure({ sample: () => { samples++ } }), loaded = yield* renderer.load(picture)
  const Hud = page(Effect.andThen(Draw2D.layer, Draw2D.Rect.add("Bar", { x: Effect.sync(() => x), y: 0, width: 20, height: 20, fill: "lime" })))
  const { at, handle } = yield* opened(Browser.surface(page(Effect.gen(function*() {
    yield* Gpu.show(loaded, { camera: ahead, cubes: Effect.sync(() => rows[turn]!) })
    yield* Hud.add("Hud")
  })), { size }), renderer.layer)
  const count = (act: () => void) => {
    const before = samples
    act()
    present(handle)
    return samples - before
  }
  count(() => {})
  expect(count(() => { x = 100 })).toBe(0)
  expect(at(110, 10)).toEqual(lime)
  expect(count(() => { turn = 1 })).toBe(1)
  expect(at(100, 90)).toEqual(blue)
})))

it.live("keeps its texts while a surface is dragged larger", () => inBrowser(Effect.gen(function*() {
  const element = yield* stage, uploads = vi.spyOn(GPUQueue.prototype, "copyExternalImageToTexture")
  element.style.cssText = "width: 201.1px; height: 100px"
  const view = Browser.surface(page(Draw2D.Text.add("Name", { x: 5, y: 50, value: "Ada", font: "30px serif", fill: "white" })), { size: "fill" })
  const handle = (yield* Effect.provide(Browser.attach(view as any, element) as any, Gpu.layer)) as Browser.Handle<unknown, never>
  yield* presentUntil(handle, () => uploads.mock.calls.length > 0)
  const canvas = element.querySelector("canvas")!, before = uploads.mock.calls.length
  for (const width of [203.7, 210, 240.6]) {
    element.style.width = `${width}px`
    yield* presentUntil(handle, () => canvas.width === Math.round(width))
  }
  expect(uploads.mock.calls.length).toBe(before)
})))

const bold = "local('Liberation Serif Bold'), local('DejaVu Serif Bold'), local('Times New Roman Bold')"
const added = (face: FontFace) =>
  Effect.acquireRelease(Effect.sync(() => { document.fonts.add(face) }), () => Effect.sync(() => { document.fonts.delete(face) }))

const named = (family: string) => page(Draw2D.Text.add("Name", { x: 5, y: 100, value: "Wim", font: `60px ${family}, monospace`, fill: "white" }))
const drawnIn = (element: Element) => element.querySelector("canvas") !== null
const lit = (element: Element) => pixels(element).data.filter((n, i) => i % 4 === 0 && n > 128).length
/** Returns once the page has heard of it. */
const comesIn = (face: FontFace) => Effect.gen(function*() {
  const heard = new Promise(resolve => { document.fonts.addEventListener("loadingdone", resolve, { once: true }) })
  yield* added(face)
  yield* Effect.promise(() => face.load())
  yield* Effect.promise(() => heard)
})

it.live("writes a text again when a face is added that had loaded before", () => inBrowser(Effect.gen(function*() {
  const { element, handle } = yield* opened(Browser.surface(named("AddedLater"), { size })), before = lit(element)
  const face = new FontFace("AddedLater", bold)
  yield* Effect.promise(() => face.load())
  yield* added(face)
  yield* presentUntil(handle, () => lit(element) > before + 100)
})))

it.live("writes a text again on a canvas that has opened after another font came in", () => inBrowser(Effect.gen(function*() {
  const view = Browser.surface(named("SeenLate"), { size: "fill" }), hidden = yield* stage, shown = yield* stage
  hidden.style.cssText = "width: 200px; height: 160px; display: none"
  shown.style.cssText = "width: 200px; height: 160px"
  // Both games use the same device. The one that starts first draws first, and its canvas opens last.
  const attach = (element: HTMLElement) => Effect.provide(Browser.attach(view as any, element) as any, Gpu.layer) as Effect.Effect<Browser.Handle<unknown, never>, never, any>
  const late = yield* attach(hidden), early = yield* attach(shown)
  const draws = { ...late, draw: (...at: Parameters<typeof late.draw>) => late.draw(...at) ?? early.draw(...at) }
  yield* presentUntil(early, () => drawnIn(shown) && lit(shown) > 0)
  yield* comesIn(new FontFace("Another", bold))
  present(early)
  hidden.style.display = ""
  yield* presentUntil(draws, () => drawnIn(hidden) && lit(hidden) > 0)
  const before = lit(shown)
  yield* comesIn(new FontFace("SeenLate", bold))
  yield* presentUntil(draws, () => lit(shown) > before + 100 && lit(shown) === lit(hidden))
})))

it.live("ends the page with the reason when a colour cannot be read", () => inBrowser(Effect.gen(function*() {
  const view = Browser.surface(page(Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "no colour" })), { size })
  const exit = yield* Effect.exit(Browser.run(view as any, yield* stage) as Effect.Effect<never>).pipe(Effect.provide(Gpu.layer))
  expect(Exit.isFailure(exit) && String((Cause.squash(exit.cause) as Error).cause)).toContain('Unable to read the color "no colour"')
})))
