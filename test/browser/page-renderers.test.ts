/** Every renderer draws a session of a page: Canvas 2D, Three, Pixi and the WebGPU adapter, in one real browser. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Node, Session } from "arcadekit"
import { Canvas, Browser, Renderer } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { presentUntil, services } from "../surfaces.ts"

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

/** The page: one session, which each test draws on a surface of its own. */
class Table extends Node.Service<Table>()("Table", {
  make: () => Effect.map(Session.add("Slider", Session.local(Game)), slider => ({ slider }))
}) {}

const size = [64, 64] as const

/** What each adapter's view was handed on each draw, so a test can see the game reach the surface. */
const seen: Record<string, number[]> = { Canvas: [], Pixi: [], Three: [], Vgpu: [] }
const watch = (name: string, x: number) => {
  seen[name]!.push(x)
  return x
}

const CanvasBox = Canvas.node(Slider, { size }, h => h.paint("box", ctx => {
  ctx.fillStyle = "#101820"
  ctx.fillRect(0, 0, 64, 64)
  ctx.fillStyle = "#44ddaa"
  ctx.fillRect(watch("Canvas", h.lerp(slider => slider.x)), 24, 16, 16)
}))

const PixiBox = Pixi.node(Slider, { size }, h =>
  h.rect("box", { x: watch("Pixi", h.lerp(slider => slider.x)), y: 24, width: 16, height: 16, fill: 0x44ddaa }))

const ThreeBox = Three.node(Slider, { size }, h => h.group(
  "stage",
  h.camera("eye", { projection: "orthographic", height: 64 }),
  h.plane("box", { position: [watch("Three", h.lerp(slider => slider.x)) - 24, 0, 0], scale: 8, color: 0x44ddaa })
))

const VgpuBox = Vgpu.node(Slider, { size }, h =>
  h.rect("box", { x: watch("Vgpu", h.lerp(slider => slider.x)), y: 24, width: 16, height: 16, fill: 0x44ddaa }))

const pageOn = (box: typeof CanvasBox | typeof PixiBox | typeof ThreeBox | typeof VgpuBox) =>
  Browser.node(Table, (h, { slider }) => h.main(h.session(slider, box, { label: "A sliding box" })))

const pages = { Canvas: pageOn(CanvasBox), Pixi: pageOn(PixiBox), Three: pageOn(ThreeBox), Vgpu: pageOn(VgpuBox) }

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
    yield* Effect.forkScoped(Effect.provide(Browser.run(pages[name], element), memory))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    expect(canvas.getAttribute("aria-label")).toBe("A sliding box")
    // The view's own size, not the element's, because it owns its surface.
    yield* until(() => expect([canvas.width, canvas.height]).toEqual([64, 64]))
    // The adapter asked the view for its shapes, and the view read the game through `h.lerp`.
    yield* until(() => expect(seen[name]!.length).toBeGreaterThan(2))
    yield* until(() => expect(Math.max(...seen[name]!)).toBeGreaterThan(0))
    expect(seen[name]!.every(x => x >= 0 && x <= 64)).toBe(true)
  }), 20_000)

it.live("the canvas adapter puts the pixels of a session on the surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Effect.provide(Browser.run(pages.Canvas, element), memory))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    yield* until(() => expect(drew(canvas)).toBe(true))
  }), 20_000)

it.live("a frame draws the commit its own tick just made", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(pages.Canvas, element)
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
  }).pipe(Effect.scoped, Effect.provide(memory)), 20_000)

class Hall extends Node.Service<Hall>()("Hall", { make: () => Effect.succeed({}) }) {}

it.live("an adapter keeps what its surfaces share until the last one has closed", () => Effect.gen(function*() {
  const log: string[] = []
  const closes = (name: string) =>
    Effect.andThen(Effect.sleep("10 millis"), Effect.sync(() => { log.push(name) }))
  const Shared = Renderer.define<object, never, never>({
    draw: {},
    open: (_canvas, _size, _crossfade, host) => Effect.gen(function*() {
      if (log.push("open") === 1) yield* Scope.addFinalizer(host, closes("host"))
      yield* Effect.addFinalizer(() => closes("surface"))
      return { present() {} }
    })
  })
  const left = Shared.node(Hall, { size: [8, 8] }, () => [])
  const right = Shared.node(Hall, { size: [8, 8] }, () => [])
  const Page = Browser.node(Hall, h => h.main(h.viewport(left), h.viewport(right)))
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(Page, yield* mount)
    yield* presentUntil(handle, () => log.length === 2)
  }))
  expect(log).toEqual(["open", "open", "surface", "surface", "host"])
}).pipe(Effect.provide(services)))
