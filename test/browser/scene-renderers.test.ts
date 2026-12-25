/** Every renderer draws a kernel scene: Canvas 2D, Three, Pixi and the WebGPU adapter, in one real browser. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema, Scope } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Input, Scene, Session } from "arcadekit"
import { Canvas, Browser, Renderer } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { presentUntil, services } from "../surfaces.ts"

const memory = Layer.provide(Input.layerBindings({ key: "scene-renderers" }), KeyValueStore.layerMemory)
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

/** One moving square, so every adapter draws something whose position comes from the committed model. */
const Slider = Scene.simulation({ name: "Slider", model: Schema.Struct({ x: Schema.Finite }) })
const SliderLogic = Slider.logic({
  init: () => ({ x: 0 }),
  step: $ => $.evolve({ x: x => (x + 2) % 64 })
})

const size = [64, 64] as const

/** What each adapter's view was handed on each draw, so a test can see the committed model reach the surface. */
const seen: Record<string, number[]> = { Canvas: [], Pixi: [], Three: [], Vgpu: [] }
const watch = (name: string, x: number) => {
  seen[name]!.push(x)
  return x
}

const CanvasPanel = Canvas.scene(SliderLogic).make({
  size,
  view: h => h.paint("box", ctx => {
    ctx.canvas.dataset["drew"] = String(Number(ctx.canvas.dataset["drew"] ?? 0) + 1)
    ctx.fillStyle = "#101820"
    ctx.fillRect(0, 0, 64, 64)
    ctx.fillStyle = "#44ddaa"
    ctx.fillRect(watch("Canvas", h.lerp(m => m.x)), 24, 16, 16)
  })
})

const PixiPanel = Pixi.scene(SliderLogic).make({
  size,
  view: h => h.rect("box", { x: watch("Pixi", h.lerp(m => m.x)), y: 24, width: 16, height: 16, fill: 0x44ddaa })
})

const ThreePanel = Three.scene(SliderLogic).make({
  size,
  view: h => h.group(
    "stage",
    h.camera("eye", { projection: "orthographic", height: 64 }),
    h.plane("box", { position: [watch("Three", h.lerp(m => m.x)) - 24, 0, 0], scale: 8, color: 0x44ddaa })
  )
})

const VgpuPanel = Vgpu.scene(SliderLogic).make({
  size,
  view: h => h.rect("box", { x: watch("Vgpu", h.lerp(m => m.x)), y: 24, width: 16, height: 16, fill: 0x44ddaa })
})

const Table = Scene.local({ name: "Table" })
const TableLogic = Table.logic({ children: () => ({ slider: Session.local(SliderLogic) }) })

/** One tree per adapter: a local root, one session, and that session drawn on a surface of its own. */
const canvasScreen = Browser.scene(SliderLogic).make({
  view: h => h.div(h.viewport(CanvasPanel, { label: "A sliding box" }))
})
const pixiScreen = Browser.scene(SliderLogic).make({
  view: h => h.div(h.viewport(PixiPanel, { label: "A sliding box" }))
})
const threeScreen = Browser.scene(SliderLogic).make({
  view: h => h.div(h.viewport(ThreePanel, { label: "A sliding box" }))
})
const vgpuScreen = Browser.scene(SliderLogic).make({
  view: h => h.div(h.viewport(VgpuPanel, { label: "A sliding box" }))
})

const treeOn = (inner: typeof canvasScreen | typeof pixiScreen | typeof threeScreen | typeof vgpuScreen) =>
  Browser.scene(TableLogic).make({ view: h => h.main.children(h.children.slider(inner)) })

/**
 * The trees by adapter name. `it.each` copies its table, and a copy of a screen loses the symbol its contract hangs
 * on, so the table holds names and the test looks the tree up here.
 */
const trees = {
  Canvas: treeOn(canvasScreen),
  Pixi: treeOn(pixiScreen),
  Three: treeOn(threeScreen),
  Vgpu: treeOn(vgpuScreen)
}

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

it.live.each(["Canvas", "Pixi", "Three", "Vgpu"] as const)("%s draws a kernel scene on a real surface", name =>
  Effect.gen(function*() {
    const element = yield* mount
    seen[name]!.length = 0
    yield* Effect.forkScoped(Effect.provide(Browser.run(trees[name], element), memory))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    expect(canvas.getAttribute("aria-label")).toBe("A sliding box")
    // The panel's own size, not the element's: a kernel panel owns its surface.
    yield* until(() => expect([canvas.width, canvas.height]).toEqual([64, 64]))
    // The adapter asked the view for its nodes, and the view read the committed model through `h.lerp`.
    yield* until(() => expect(seen[name]!.length).toBeGreaterThan(2))
    yield* until(() => expect(Math.max(...seen[name]!)).toBeGreaterThan(0))
    expect(seen[name]!.every(x => x >= 0 && x <= 64)).toBe(true)
  }), 20_000)

it.live("the canvas adapter puts the kernel scene's pixels on the surface", () =>
  Effect.gen(function*() {
    const element = yield* mount
    yield* Effect.forkScoped(Effect.provide(Browser.run(trees.Canvas, element), memory))
    yield* until(() => expect(element.querySelector("canvas")).not.toBeNull())
    const canvas = element.querySelector("canvas")!
    yield* until(() => expect(drew(canvas)).toBe(true))
  }), 20_000)

it.live("a frame draws the commit its own tick just made", () =>
  Effect.gen(function*() {
    const element = yield* mount
    const handle = yield* Browser.attach(trees.Canvas, element)
    yield* until(() => {
      handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, 0)
      expect(seen["Canvas"]!.length).toBeGreaterThan(0)
    })
    for (let i = 1; i <= 3; i++) {
      // A display frame does both in one go, so nothing that waits for a later task may stand between them.
      yield* handle.tick
      seen["Canvas"]!.length = 0
      handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, i * 16)
      const { x } = [...handle.shell.sessions.values()][0]!.state.nodes[0]!.model as { readonly x: number }
      expect(seen["Canvas"]).toEqual([x])
    }
  }).pipe(Effect.scoped, Effect.provide(memory)), 20_000)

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
  const HallLogic = Scene.local({ name: "Hall" }).logic({})
  const Left = Shared.scene(HallLogic).make({ size: [8, 8], view: () => [] })
  const Right = Shared.scene(HallLogic).make({ size: [8, 8], view: () => [] })
  const Page = Browser.scene(HallLogic).make({ view: h => h.main(h.viewport(Left), h.viewport(Right)) })
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* Browser.attach(Page, yield* mount)
    yield* presentUntil(handle, () => log.length === 2)
  }))
  expect(log).toEqual(["open", "open", "surface", "surface", "host"])
}).pipe(Effect.provide(services)))
