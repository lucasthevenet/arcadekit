/** Every renderer draws a session of a page: Canvas 2D, Three, Pixi and the WebGPU adapter, in one real browser. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node } from "arcadekit"
import { Canvas, Browser, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { presentUntil, services } from "../../packages/arcadekit/test/surfaces.ts"

const memory = Layer.provide(Input.layerBindings({ key: "page-renderers" }), KeyValueStore.layerMemory)
const until = (check: () => void) => Effect.promise(() => vi.waitFor(check, { timeout: 8000, interval: 16 }))

const mount = Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

afterEach(() => {
  vi.restoreAllMocks()
  document.querySelectorAll("canvas").forEach(canvas => canvas.remove())
})

/** One moving square, so every adapter draws something whose position comes from the game. */
class Slider extends Node.Service<Slider>()("Slider", {
  make: Effect.fnUntraced(function*() {
    const x = yield* Node.state(0)
    yield* Node.process(x.update(at => (at + 2) % 64))
    return { x: x.get }
  })
}) {}
const Game = Node.simulation(Slider)

const size = [64, 64] as const

/** Where each renderer was told to draw on each frame, so a test can see the game reach the surface. */
const seen: Record<string, number[]> = { Canvas: [], Pixi: [], Three: [], Vgpu: [] }
const watch = (name: string, x: number) => {
  seen[name]!.push(x)
  return x
}

class CanvasBox extends Node.Service<CanvasBox>()("CanvasBox", {
  make: ({ x }: Node.Observed<typeof Slider>) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const at = watch("Canvas", yield* Node.between(x))
    return h.paint("box", ctx => {
      ctx.fillStyle = "#101820"
      ctx.fillRect(0, 0, 64, 64)
      ctx.fillStyle = "#44ddaa"
      ctx.fillRect(at, 24, 16, 16)
    })
  }))
}) {}

class PixiBox extends Node.Service<PixiBox>()("PixiBox", {
  make: ({ x }: Node.Observed<typeof Slider>) => Pixi.paint(Effect.fnUntraced(function*(h) {
    return h.rect("box", { x: watch("Pixi", yield* Node.between(x)), y: 24, width: 16, height: 16, fill: 0x44ddaa })
  }))
}) {}

class ThreeBox extends Node.Service<ThreeBox>()("ThreeBox", {
  make: Effect.fnUntraced(function*({ x }: Node.Observed<typeof Slider>) {
    yield* Draw3D.Camera.add("Eye", { projection: "orthographic", height: 64, near: -5 })
    yield* Draw3D.Plane.add("Box", {
      position: Effect.map(Node.between(x), x => [watch("Three", x) - 24, 0, 0] as const), scale: 8, color: 0x44ddaa
    })
  })
}) {}

class VgpuBox extends Node.Service<VgpuBox>()("VgpuBox", {
  make: ({ x }: Node.Observed<typeof Slider>) => Vgpu.paint(Effect.fnUntraced(function*(h) {
    return h.rect("box", { x: watch("Vgpu", yield* Node.between(x)), y: 24, width: 16, height: 16, fill: 0x44ddaa })
  }))
}) {}

const label = "A sliding box"
const pages = {
  Canvas: { view: Browser.game(Game, CanvasBox, { size, label }), layer: Canvas.layer },
  Pixi: { view: Browser.game(Game, PixiBox, { size, label }), layer: Pixi.layer },
  Three: { view: Browser.game(Game, ThreeBox, { size, label }), layer: Three.layer },
  Vgpu: { view: Browser.game(Game, VgpuBox, { size, label }), layer: Vgpu.layer }
}
const play = (name: keyof typeof pages, element: Element) =>
  Browser.run(pages[name].view, element).pipe(Effect.provide([memory, pages[name].layer]))

const pixels = (canvas: HTMLCanvasElement) => {
  const copy = document.createElement("canvas")
  copy.width = canvas.width
  copy.height = canvas.height
  copy.getContext("2d")!.drawImage(canvas, 0, 0)
  return copy.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height).data
}

/** Whether the adapter put the box's green anywhere on the surface. */
const drew = (canvas: HTMLCanvasElement) => {
  const data = pixels(canvas)
  for (let at = 0; at < data.length; at += 4) {
    if (data[at]! < 120 && data[at + 1]! > 150 && data[at + 2]! > 100) return true
  }
  return false
}

it.live.each(["Canvas", "Pixi", "Three", "Vgpu"] as const)("%s draws a session on a real surface", name =>
  Effect.gen(function*() {
    const element = yield* mount
    seen[name]!.length = 0
    yield* Effect.forkScoped(play(name, element))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    expect(element.querySelector("[aria-label]")!.getAttribute("aria-label")).toBe(label)
    // The size of the surface, and not that of the element around it.
    yield* until(() => expect([canvas.width, canvas.height]).toEqual([64, 64]))
    // The renderer asked for the shapes, and they read the game between its ticks.
    yield* until(() => expect(seen[name]!.length).toBeGreaterThan(2))
    yield* until(() => expect(Math.max(...seen[name]!)).toBeGreaterThan(0))
    expect(seen[name]!.every(x => x >= 0 && x <= 64)).toBe(true)
  }), 20_000)

it.live("the canvas adapter puts the pixels of a session on the surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(play("Canvas", element))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    yield* until(() => expect(drew(canvas)).toBe(true))
  }), 20_000)

it.live("a frame draws the commit its own tick just made", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(pages.Canvas.view, element)
    yield* until(() => {
      handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, 0)
      expect(seen["Canvas"]!.length).toBeGreaterThan(0)
    })
    for (let i = 1; i <= 3; i++) {
      // A display frame does both in one go, so nothing that waits for a later task may stand between them.
      yield* handle.tick
      seen["Canvas"]!.length = 0
      handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, i * 16)
      const { tick } = [...handle.page.sessions.values()][0]!.running!.state
      expect(seen["Canvas"]).toEqual([2 * tick])
    }
  }).pipe(Effect.scoped, Effect.provide([memory, Canvas.layer])), 20_000)

class Hall extends Node.Service<Hall>()("Hall", {
  make: () => Draw2D.Rect.add("Floor", { x: 0, y: 0, width: 8, height: 8, fill: "white" })
}) {}

it.live("a renderer keeps what its surfaces share until the last one has closed", () => Effect.gen(function*() {
  const log: string[] = []
  const closes = (name: string) =>
    Effect.andThen(Effect.sleep("10 millis"), Effect.sync(() => { log.push(name) }))
  const shared = Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, one => ({
    ...one,
    open: (...[, , , host]: Parameters<typeof one.open>) => Effect.gen(function*() {
      if (log.push("open") === 1) yield* Scope.addFinalizer(host, closes("host"))
      yield* Effect.addFinalizer(() => closes("surface"))
      return { present() {} }
    })
  }))).pipe(Layer.provide(Canvas.layer))
  const left = Browser.surface(Hall, { size: [8, 8] }), right = Browser.surface(Hall, { size: [8, 8] })
  const Page = Browser.node(Hall, h => h.main(h.viewport(left), h.viewport(right)))
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* Effect.provide(Browser.attach(Page, yield* mount), shared)
    yield* presentUntil(handle, () => log.length === 2)
  }))
  expect(log).toEqual(["open", "open", "surface", "surface", "host"])
}).pipe(Effect.provide(services)))
