import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { cdp } from "vitest/browser"
import { run as webgl } from "../pixi-three.browser.ts"
import { present, presentUntil, services, stage } from "../surfaces.ts"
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
    expect(yield* webgl(name)).toEqual({ x: 152, cycles: 5 })
  }))

it.live("Vgpu replaces lost devices and releases the remounted host", () => Effect.gen(function*() {
  expect(yield* webgpu).toEqual({ cycles: 5, devices: 7, errors: [] })
}))

it.live("all GPU hosts paint two instances of one scene in placement order on the root device", () =>
  Effect.gen(function*() {
    const Tile = Scene.local({ name: "Tile", key: Schema.String, props: Schema.Struct({ x: Schema.Int }) })
    const TileLogic = Tile.logic({})
    const Pair = Scene.local({ name: "Pair" })
    const PairLogic = Pair.logic({
      children: () => ({
        left: Scene.child(TileLogic, { key: "left", props: { x: 0 } }),
        right: Scene.child(TileLogic, { key: "right", props: { x: 24 } })
      })
    })
    const order: number[] = []
    const seen = (x: number) => {
      order.push(x)
      return x
    }
    const pixi = Pixi.scene(TileLogic).make({
      view: h => h.rect("tile", { x: seen(h.props.x), y: 0, width: 24, height: 48, fill: 0x0088ff })
    })
    const three = Three.scene(TileLogic).make({
      view: h => h.plane("tile", { position: [seen(h.props.x) - 12, 0, 0], scale: 10, color: 0x0088ff })
    })
    const gpu = Vgpu.scene(TileLogic).make({
      view: h => h.rect("tile", { x: seen(h.props.x), y: 0, width: 24, height: 48, fill: 0x0088ff })
    })
    const size = [48, 48] as const
    const screens = {
      Pixi: Pixi.scene(PairLogic).make({
        size, view: h => [
          h.children.right(pixi),
          h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }),
          h.children.left(pixi)
        ]
      }),
      Three: Three.scene(PairLogic).make({
        size, view: h => [
          h.children.right(three),
          h.group("divider", h.camera("eye", { projection: "orthographic", height: 48 })),
          h.children.left(three)
        ]
      }),
      Vgpu: Vgpu.scene(PairLogic).make({
        size, view: h => [
          h.children.right(gpu),
          h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }),
          h.children.left(gpu)
        ]
      })
    }
    for (const [name, screen] of Object.entries(screens)) {
      yield* Effect.scoped(Effect.gen(function*() {
        const element = yield* stage
        const handle = yield* Browser.attach(screen, element)
        order.length = 0
        yield* presentUntil(handle, () => order.length > 0)
        // Only the draw is counted: the commit asked the views for their children before this.
        order.length = 0
        present(handle)
        expect(order, name).toEqual([24, 0])
        expect(element.querySelectorAll("canvas").length, name).toBe(1)
        expect(handle.shell.state.nodes.map(node => node.path), name).toContain("Host/Pair/Tile:left")
      }))
    }
  }).pipe(Effect.provide(services)))

it.live("a child can switch from Three to Canvas without replacing its parallel overview", () =>
  Effect.gen(function*() {
    class Switch extends Message.make("Switch") {}
    let starts = 0
    const Table = Scene.local({ name: "Table", model: Schema.Struct({ start: Schema.Int }) })
    const TableLogic = Table.logic({ init: () => ({ start: ++starts }) })
    const Lobby = Scene.local({ name: "Lobby", messages: [Switch], model: Schema.Struct({ flat: Schema.Boolean }) })
    const LobbyLogic = Lobby.logic({
      init: () => ({ flat: false }),
      children: () => ({ table: Scene.child(TableLogic) }),
      update: { Switch: $ => $.set({ flat: true }) }
    })
    const Board = Three.configure({ preserveDrawingBuffer: true }).scene(TableLogic).make({
      size: [96, 48],
      view: h => h.group("board",
        h.camera("eye", { projection: "orthographic", height: 48 }),
        h.plane("tile", { scale: 12, color: 0xff0000 }))
    })
    const flat = (name: string) => Canvas.scene(TableLogic).make({
      size: [96, 48],
      view: h => h.paint("table", ctx => {
        ctx.canvas.dataset["name"] = name
        ctx.canvas.dataset["tick"] = String(h.tick)
      })
    })
    const Flat = flat("board"), Overview = flat("overview")
    const LobbyView = Browser.scene(LobbyLogic).make({
      view: (h, model) => h.main(
        h.children.table(model.flat ? Flat : Board),
        h.children.table(Overview),
        h.button.on("click", new Switch()).children("Switch"))
    })
    const element = yield* stage
    const handle = yield* Browser.attach(LobbyView, element)
    const canvases = () => Array.from(element.querySelectorAll("canvas"))
    const red = (canvas: HTMLCanvasElement) => {
      const gl = canvas.getContext("webgl2")
      const pixel = new Uint8Array(4)
      gl?.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0] === 255 && pixel[1] === 0
    }
    yield* presentUntil(handle, () => canvases()[1]?.dataset["tick"] !== undefined && red(canvases()[0]!))
    const [first, overview] = canvases()
    expect(overview!.dataset["tick"]).toBe(String(handle.shell.state.tick))
    element.querySelector("button")!.click()
    yield* handle.tick
    yield* presentUntil(handle, () => canvases()[0]?.dataset["name"] === "board")
    const [next, same] = canvases()
    expect(first!.isConnected).toBe(false)
    expect(next!.getContext("2d")).toBeTruthy()
    expect(same).toBe(overview)
    expect(next!.dataset["tick"]).toBe(overview!.dataset["tick"])
    expect(starts).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(services)))
