/** Nodes that draw themselves look the same with `@arcadekit/gpu` as on a canvas, also over a world. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import { Node, Node2D, Node3D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { compared, names, pixels, size, tiles } from "../draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { census, devices } from "./gpu-pictures.ts"
import { guard } from "./guard.ts"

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
const over = (hud: Effect.Effect<any, never, any>) => Effect.map(Gpu.load(picture), loaded => {
  const Thing = Cube(hud)
  return Gpu.surface(page(Effect.gen(function*() {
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
  const { at, handle } = yield* opened(Gpu.surface(page(Effect.gen(function*() {
    const match = yield* Session.add("Match", Session.local(Node.simulation(Ship)))
    yield* Node.follow(Ship, Fuel, { in: match })
  })), { size }))
  for (let i = 0; i < 3; i++) yield* handle.tick
  present(handle)
  expect([at(5, 5), at(28, 5), at(32, 5), at(100, 80)]).toEqual([lime, lime, black, blue])
})))

it.live("says what to do about a shape that is in the wrong kind of picture", () => inBrowser(Effect.gen(function*() {
  const dot = Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "red" })
  const saysOf = (view: unknown, layer: Layer.Layer<any>) => Effect.gen(function*() {
    const exit = yield* Effect.exit(Browser.run(view as any, yield* stage) as Effect.Effect<never>).pipe(Effect.provide(layer))
    return Exit.isFailure(exit) ? String((Cause.squash(exit.cause) as Error).cause) : ""
  })
  expect(yield* saysOf(yield* over(dot), Gpu.layer)).toContain("Put it on a surface or in a layer of its own kind, such as Draw2D.layer")
  const loaded = yield* Gpu.load(picture)
  expect(yield* saysOf(Draw2D.surface(page(Gpu.show(loaded, { camera: ahead, cubes: [] })), { size }), Gpu.layer)).toContain('"Page" is drawn by @arcadekit/gpu/Gpu3D')
  // The last layer of a program wins, so this one draws the plane with a renderer that knows nothing of the world.
  expect(yield* saysOf(yield* over(Effect.andThen(Draw2D.layer, dot)), Layer.merge(Gpu.layer, Canvas.layer))).toContain("Provide one renderer for both")
})))

// ---- What it keeps

it.live("uploads and draws only what has changed, and keeps nothing that is gone", () => inBrowser(Effect.gen(function*() {
  const all = census(), submits = vi.spyOn(GPUQueue.prototype, "submit"), uploads = vi.spyOn(GPUQueue.prototype, "copyExternalImageToTexture")
  const still = yield* Effect.promise(() => createImageBitmap(tiles())), sheet = tiles()
  let label = "Ada", moving = false, shows = true
  const visible = Effect.sync(() => shows)
  const { handle, at } = yield* opened(Draw2D.surface(page(Effect.gen(function*() {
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
      Draw2D.surface(page(Draw2D.Image.add("Tiles", { x: 0, y: 0, width: 160, height: 160, image: tiles() })), { size }),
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
  const { element, handle } = yield* opened(Draw2D.surface(page(Effect.gen(function*() {
    yield* Draw2D.Text.add("Name", { x: 5, y: 100, value: "Wim", font: "60px LaterStill, monospace", fill: "white" })
  })), { size }))
  const lit = () => pixels(element).data.filter((n, i) => i % 4 === 0 && n > 128).length
  const before = lit(), face = new FontFace("LaterStill", "local('Liberation Serif Bold'), local('DejaVu Serif Bold'), local('Times New Roman Bold')")
  yield* Effect.acquireRelease(Effect.sync(() => document.fonts.add(face)), () => Effect.sync(() => { document.fonts.delete(face) }))
  yield* Effect.promise(() => face.load())
  yield* presentUntil(handle, () => Math.abs(lit() - before) > 100)
  const after = lit(), first = opens[0]!
  first.destroy()
  yield* Effect.promise(() => first.lost)
  yield* presentUntil(handle, () => opens.length === 2)
  yield* presentUntil(handle, () => lit() === after)
})))

it.live("ends the page with the reason when a colour cannot be read", () => inBrowser(Effect.gen(function*() {
  const view = Draw2D.surface(page(Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "no colour" })), { size })
  const exit = yield* Effect.exit(Browser.run(view as any, yield* stage) as Effect.Effect<never>).pipe(Effect.provide(Gpu.layer))
  expect(Exit.isFailure(exit) && String((Cause.squash(exit.cause) as Error).cause)).toContain('Unable to read the color "no colour"')
})))
