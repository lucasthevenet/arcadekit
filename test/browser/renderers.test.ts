import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import type { Surface } from "vgpu"
import { run as webgl } from "../pixi-three.browser.ts"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { run as webgpu } from "../vgpu.browser.ts"
import { guard } from "./guard.ts"

guard()

it.live.each(["Pixi", "Three"] as const)("%s restores WebGL resources after repeated context loss", name =>
  Effect.gen(function*() {
    expect(yield* webgl(name)).toEqual({ x: 152, cycles: 5 })
  }))

it.live("Vgpu replaces lost devices and releases the remounted host", () => Effect.gen(function*() {
  expect(yield* webgpu).toEqual({ cycles: 5, devices: 7, errors: [] })
}))

/** One flat color as an image, which a browser reads as sRGB. */
const swatch = (color: string) => {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 4
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = color
  ctx.fillRect(0, 0, 4, 4)
  return canvas.toDataURL()
}

/** Brighter than white, in the first eight columns only. */
const glow = prepareShader(`
  @fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
    if (at.x >= 8) { discard; }
    return vec4f(1.5, 0.25, 0, 1);
  }
`)

type Color = readonly [red: number, green: number, blue: number, alpha: number]
const red: Color = [1, 0, 0, 1], black: Color = [0, 0, 0, 1]
/** An sRGB red in Display P3, which can show a redder one. */
const mapped: Color = [.918, .2, .139, 1]
const looks: readonly {
  readonly name: string
  readonly settings: Vgpu.Settings
  readonly effect: Color
  readonly sprite: Color
  readonly empty: Color
}[] = [
  { name: "its defaults", settings: {}, effect: [1, .25, 0, 1], sprite: red, empty: black },
  {
    name: "Display P3", settings: { colorSpace: "display-p3" },
    effect: [1, .25, 0, 1], sprite: mapped, empty: black
  },
  {
    name: "a float format", settings: { format: "rgba16float" },
    effect: [1.5, .25, 0, 1], sprite: red, empty: black
  },
  {
    name: "a smooth, transparent canvas in P3 floats",
    settings: { format: "rgba16float", colorSpace: "display-p3", alphaMode: "premultiplied", antialias: true },
    effect: [1.5, .25, 0, 1], sprite: mapped, empty: [0, 0, 0, 0]
  },
  {
    name: "a background and alpha", settings: { alphaMode: "premultiplied", background: 0x0000ff },
    effect: [1, .25, 0, 1], sprite: red, empty: [0, 0, 1, 1]
  }
]
class Swatch extends Node.Service<Swatch>()("Swatch", { make: () => Effect.succeed({}) }) {}

it.live.each(looks)(
  "Vgpu draws shapes, images and shaders with $name", ({ settings, effect, sprite, empty }) =>
    Effect.gen(function*() {
      const failures: string[] = []
      let surface: Surface | undefined
      const View = Vgpu.configure({
        ...settings,
        onError: error => { failures.push(error.message) },
        beforeRender: (_gpu, target) => { surface = target }
      }).node(Swatch, { size: [40, 8], assets: { image: Asset.texture(swatch("#ff0000")) } }, h => [
        h.effect("glow", glow),
        h.rect("rect", { x: 8, y: 0, width: 8, height: 8, fill: 0x00ff00 }),
        h.sprite("sprite", h.assets.image, { x: 16, y: 0, width: 8, height: 8 }),
        h.batch("batch", null, 1, out => {
          out.x = 24
          out.width = out.height = 8
          out.tint = 0xff00ff
        })
      ])
      const element = yield* stage
      const handle = yield* Browser.attach(View, element)
      yield* presentUntil(handle, () => surface !== undefined)
      present(handle)
      const { width } = surface!.canvas
      const pixels = yield* Effect.promise(() => surface!.color.readFloats({ mipLevel: 0, region: "all" }))
      const at = (x: number) => Array.from(pixels.subarray((4 * width + x) * 4, (4 * width + x) * 4 + 4))
      const near = (x: number, color: readonly number[]) =>
        at(x).forEach((value, i) => expect(value, `x ${x}, channel ${i}`).toBeCloseTo(color[i]!, 2))
      near(4, effect)
      near(12, [0, 1, 0, 1])
      near(20, sprite)
      near(28, [1, 0, 1, 1])
      near(36, empty)

      const configured = surface!.context.getConfiguration()!
      expect(configured.format).toBe(settings.format ?? navigator.gpu.getPreferredCanvasFormat())
      expect(configured.colorSpace).toBe(settings.colorSpace ?? "srgb")
      expect(configured.alphaMode).toBe("premultiplied")
      expect(failures).toEqual([])
    }).pipe(Effect.scoped, Effect.provide(services)))

class Tile extends Node.Service<Tile>()("Tile", {
  make: ({ x }: { readonly x: number }) => Effect.succeed({ x })
}) {}
class Pair extends Node.Service<Pair>()("Pair", {
  make: Effect.fnUntraced(function*() {
    yield* Tile.add("Right", { x: 24 })
    yield* Tile.add("Left", { x: 0 })
  })
}) {}

it.live("all GPU hosts paint two nodes of one class in tree order on the surface of the view that draws them", () =>
  Effect.gen(function*() {
    const order: number[] = []
    const seen = (x: number) => {
      order.push(x)
      return x
    }
    const pixi = Pixi.node(Tile, (h, { x }) => h.rect("tile", { x: seen(x), y: 0, width: 24, height: 48, fill: 0x0088ff }))
    const three = Three.node(Tile, (h, { x }) => h.plane("tile", { position: [seen(x) - 12, 0, 0], scale: 10, color: 0x0088ff }))
    const gpu = Vgpu.node(Tile, (h, { x }) => h.rect("tile", { x: seen(x), y: 0, width: 24, height: 48, fill: 0x0088ff }))
    const size = [48, 48] as const
    const screens = {
      Pixi: Pixi.node(Pair, { size }, h => [
        h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }), ...h.nodes(pixi)
      ]),
      Three: Three.node(Pair, { size }, h => [h.camera("eye", { projection: "orthographic", height: 48 }), ...h.nodes(three)]),
      Vgpu: Vgpu.node(Pair, { size }, h => [
        h.rect("divider", { x: 24, y: 0, width: 1, height: 48, fill: 0xffffff }), ...h.nodes(gpu)
      ])
    }
    for (const [name, screen] of Object.entries(screens)) {
      yield* Effect.scoped(Effect.gen(function*() {
        const element = yield* stage
        const handle = yield* Browser.attach(screen, element)
        yield* presentUntil(handle, () => order.length > 0)
        order.length = 0
        present(handle)
        expect(order, name).toEqual([24, 0])
        expect(element.querySelectorAll("canvas").length, name).toBe(1)
        order.length = 0
      }))
    }
  }).pipe(Effect.provide(services)))

it.live.each(["Pixi", "Three"] as const)("%s keeps the objects of one view while another comes and goes before it", name =>
  Effect.gen(function*() {
    let shadows = true, twice = false
    let children: readonly object[] = []
    const size = [48, 48] as const
    const screens = {
      Pixi: () => {
        const { node } = Pixi.configure({ beforeRender: stage => { children = [...stage.children] } })
        const shadow = node(Tile, (h, { x }) => h.rect("tile", { x, y: 4, width: 24, height: 44, fill: 0x222222 }))
        const tile = node(Tile, (h, { x }) => h.rect("tile", { x, y: 0, width: 24, height: 44, fill: 0x0088ff }))
        return node(Pair, { size }, h =>
          [...(shadows ? h.nodes(shadow) : []), ...h.nodes(tile), ...(twice ? h.nodes(tile) : [])])
      },
      Three: () => {
        const { node } = Three.configure({ beforeRender: scene => { children = [...scene.children] } })
        const shadow = node(Tile, (h, { x }) => h.plane("tile", { position: [x, -4, -1], color: 0x222222 }))
        const tile = node(Tile, (h, { x }) => h.plane("tile", { position: [x, 0, 0], color: 0x0088ff }))
        return node(Pair, { size }, h =>
          [...(shadows ? h.nodes(shadow) : []), ...h.nodes(tile), ...(twice ? h.nodes(tile) : [])])
      }
    }
    const handle = yield* Browser.attach(screens[name](), yield* stage)
    const drawn = () => {
      present(handle)
      return children
    }
    yield* presentUntil(handle, () => children.length === 4)
    const [under, , right, left] = children
    shadows = false
    const alone = drawn()
    expect(alone.length).toBe(2)
    expect(alone[0]).toBe(right)
    expect(alone[1]).toBe(left)
    shadows = true
    const back = drawn()
    expect(back[0]).not.toBe(under)
    expect(back[2]).toBe(right)
    expect(back[3]).toBe(left)
    // The same view once more draws the same two nodes again, with objects of their own.
    twice = true
    const [, , first, second, third, fourth] = drawn()
    expect(first).toBe(right)
    expect(second).toBe(left)
    expect(new Set([first, second, third, fourth]).size).toBe(4)
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a child can switch from Three to Canvas without replacing its parallel overview", () =>
  Effect.gen(function*() {
    let starts = 0
    class Table extends Node.Service<Table>()("Table", { make: () => Effect.sync(() => ({ start: ++starts })) }) {}
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.fnUntraced(function*() {
        const flat = yield* Node.state(false)
        yield* Table.add("Table")
        return { flat: flat.get, flatten: flat.set(true) }
      })
    }) {}
    const Board = Three.configure({ preserveDrawingBuffer: true }).node(Table, { size: [96, 48] }, h => h.group("board",
      h.camera("eye", { projection: "orthographic", height: 48 }),
      h.plane("tile", { scale: 12, color: 0xff0000 })))
    const flat = (name: string) => Canvas.node(Table, { size: [96, 48] }, h => h.paint("table", ctx => {
      ctx.canvas.dataset["name"] = name
      ctx.canvas.dataset["tick"] = String(h.tick)
    }))
    const Flat = flat("board"), Overview = flat("overview")
    const LobbyView = Browser.node(Lobby, Effect.fnUntraced(function*(h, lobby) {
      return h.main(
        ...h.nodes((yield* lobby.flat) ? Flat : Board),
        ...h.nodes(Overview),
        h.button.on("click", lobby.flatten).children("Switch"))
    }))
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
    expect(overview!.dataset["tick"]).toBe(String(handle.page.tick))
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
