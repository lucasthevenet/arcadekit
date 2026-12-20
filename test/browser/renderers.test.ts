import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { cdp } from "vitest/browser"
import { run as webgl } from "../pixi-three.browser.ts"
import { run as webgpu } from "../vgpu.browser.ts"

beforeEach(async () => {
  const errors: string[] = []
  // Driver diagnostics are emitted by Chromium directly, outside the JavaScript console.
  const session = cdp()
  const driverLog = ({ entry }: { entry: { text: string } }) => {
    if (/INVALID_OPERATION|INVALID_VALUE/.test(entry.text)) errors.push(entry.text)
  }
  session.on("Log.entryAdded", driverLog)
  await session.send("Log.enable")
  vi.spyOn(console, "error").mockImplementation((...values) => { errors.push(values.join(" ")) })
  vi.spyOn(console, "warn").mockImplementation((...values) => {
    if (/INVALID_OPERATION|INVALID_VALUE/.test(values.join(" "))) errors.push(values.join(" "))
  })
  return async () => {
    session.off("Log.entryAdded", driverLog)
    await session.send("Log.disable")
    expect(errors).toEqual([])
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.querySelectorAll("canvas").forEach(canvas => canvas.remove())
})

it.live.each(["Pixi", "Three"] as const)("%s restores WebGL resources after repeated context loss", name =>
  Effect.gen(function*() {
    expect(yield* webgl(name)).toMatchObject({ x: 152, cycles: 5, pendingFrames: 0 })
  }))

it.live("Vgpu replaces lost devices and releases the remounted host", () => Effect.gen(function*() {
  expect(yield* webgpu).toEqual({ cycles: 5, devices: 7, errors: [] })
}))

it.live("all GPU hosts paint two instances of one scene in placement order on the root device", () =>
  Effect.gen(function*() {
    const Tile = Scene.define({ name: "Tile", props: Schema.Struct({ x: Schema.Int }) }).logic({})
    const Pair = Scene.define({
      name: "Pair", children: () => ({
        left: Scene.child(Tile, { props: { x: 0 } }),
        right: Scene.child(Tile, { props: { x: 24 } })
      })
    }).logic({})
    const order: number[] = []
    const pixi = Pixi.scene(Tile).make({ view: h => {
      const { props } = h
      order.push(props.x)
      return h.rect("tile", { x: props.x, y: 0, width: 24, height: 48, fill: 0x0088ff })
    } })
    const three = Three.scene(Tile).make({ view: h => {
      const { props } = h
      order.push(props.x)
      return h.group("board",
        h.camera("eye", { projection: "orthographic", height: 48 }),
        h.plane("tile", { position: [props.x - 12, 0, 0], scale: 10, color: 0x0088ff }))
    } })
    const gpu = Vgpu.scene(Tile).make({ view: h => {
      const { props } = h
      order.push(props.x)
      return h.rect("tile", { x: props.x, y: 0, width: 24, height: 48, fill: 0x0088ff })
    } })
    const size = [48, 48] as const
    const pixiScreen = Pixi.scene(Pair).make({
      size, view: h => [
        h.children.right(pixi),
        h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }),
        h.children.left(pixi)
      ]
    })
    const threeScreen = Three.scene(Pair).make({
      size, view: h => [
        h.children.right(three),
        h.group("divider", h.camera("eye", { projection: "orthographic", height: 48 })),
        h.children.left(three)
      ]
    })
    const gpuScreen = Vgpu.scene(Pair).make({
      size, view: h => [
        h.children.right(gpu),
        h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }),
        h.children.left(gpu)
      ]
    })
    const target = () => document.body.appendChild(document.createElement("canvas"))
    for (const mount of [
      BrowserHost.mountEffect(pixiScreen, {}, target()),
      BrowserHost.mountEffect(threeScreen, {}, target()),
      BrowserHost.mountEffect(gpuScreen, {}, target())
    ]) {
      order.length = 0
      const game = yield* mount
      expect(order).toEqual([24, 0])
      expect(yield* game.read(s => s.scenes.length)).toBe(3)
      yield* game.stop
    }
  }))

it.live("a child can switch from Three to Canvas without replacing its parallel overview", () =>
  Effect.scoped(Effect.gen(function*() {
    class Switch extends Message.make("Switch") {}
    let starts = 0
    const Table = Scene.define({ name: "Table", model: Schema.Int }).logic({
      init: () => ++starts
    })
    const Lobby = Scene.define({
      name: "Lobby", messages: [Switch], model: Schema.Boolean,
      children: () => ({ table: Scene.child(Table, { props: {} }) })
    }).logic({ init: () => false, update: { Switch: $ => $.set(true) } })
    let rendered = -1
    const Board = Three.configure({ preserveDrawingBuffer: true }).scene(Table).make({
      size: [96, 48],
      view: h => {
        rendered = h.tick
        return h.group("board",
          h.camera("eye", { projection: "orthographic", height: 48 }),
          h.plane("tile", { scale: 12, color: 0xff0000 }))
      }
    })
    const Flat = Canvas.scene(Table).make({
      size: [96, 48],
      view: h => h.paint("table", ctx => { ctx.canvas.dataset.tick = String(h.tick) })
    })
    const Screen = Browser.scene(Lobby).make({
      view: (h, flat) => h.main(
        h.children.table(flat ? Flat : Board),
        h.children.table(Flat, { key: "overview", input: false }),
        h.button.on("click", new Switch()).children("Switch"))
    })
    const root = yield* Effect.acquireRelease(
      Effect.sync(() => document.body.appendChild(document.createElement("div"))),
      div => Effect.sync(() => div.remove())
    )
    const host = yield* BrowserHost.mountEffect(Screen, {}, root)
    const canvases = () => Array.from(root.querySelectorAll("canvas"))
    yield* Effect.promise(async () => {
      await expect.poll(() => rendered).toBeGreaterThan(0)
      const [first, overview] = canvases()
      expect(overview!.dataset.tick).toBe(String(rendered))
      expect(overview!.dataset.instance).toBe(first!.dataset.instance)
      const gl = first!.getContext("webgl2")!
      const pixel = new Uint8Array(4)
      gl.readPixels(first!.width / 2, first!.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      expect(Array.from(pixel)).toEqual([255, 0, 0, 255])
      const before = rendered
      root.querySelector("button")!.click()
      await expect.poll(() => Number(canvases()[0]?.dataset.tick)).toBeGreaterThan(before)
      const [next, same] = canvases()
      expect(first!.isConnected).toBe(false)
      expect(next!.getContext("2d")).toBeTruthy()
      expect(same).toBe(overview)
      expect(next!.dataset.instance).toBe(overview!.dataset.instance)
      expect(next!.dataset.tick).toBe(overview!.dataset.tick)
      expect(starts).toBe(1)
    })
    yield* host.stop
    expect(root.childElementCount).toBe(0)
  })))
