import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Action, Scene } from "arcadekit"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Three } from "@arcadekit/three"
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

it.live("a child can switch from Three to Canvas without replacing its parallel overview", () =>
  Effect.scoped(Effect.gen(function*() {
    class Switch extends Action.make("Switch") {}
    let starts = 0
    const Table = Scene.define({ name: "Table", model: Schema.Int }).logic({
      init: () => ++starts
    })
    const Lobby = Scene.define({
      name: "Lobby", actions: [Switch], model: Schema.Boolean,
      children: () => ({ table: Scene.child(Table, { props: {} }) })
    }).logic({ init: () => false, update: { Switch: $ => $.set(true) } })
    let rendered = -1
    const Board = Three.configure({ preserveDrawingBuffer: true }).scene(Table).make({
      size: [96, 48],
      view: (h, frame) => {
        rendered = frame.tick
        return h.group("board",
          h.camera("eye", { projection: "orthographic", height: 48 }),
          h.plane("tile", { scale: 12, color: 0xff0000 }))
      }
    })
    const Flat = Canvas.scene(Table).make({
      size: [96, 48],
      view: (h, frame) => h.paint("table", ctx => { ctx.canvas.dataset.tick = String(frame.tick) })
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
