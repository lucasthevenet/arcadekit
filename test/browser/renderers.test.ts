import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import type { Surface } from "vgpu"
import { run as webgl } from "../pixi-three.browser.ts"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"
import { run as webgpu } from "../vgpu.browser.ts"
import { guard } from "../../packages/arcadekit/test/browser/guard.ts"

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
class Swatch extends Node.Service<Swatch>()("Swatch", {
  make: Effect.fnUntraced(function*() {
    const image = yield* Node.load(Asset.texture(swatch("#ff0000")))
    yield* Vgpu.paint(Effect.fnUntraced(function*(h) {
      return [
        h.effect("glow", glow),
        h.rect("rect", { x: 8, y: 0, width: 8, height: 8, fill: 0x00ff00 }),
        h.sprite("sprite", (yield* image)!, { x: 16, y: 0, width: 8, height: 8 }),
        h.batch("batch", null, 1, out => {
          out.x = 24
          out.width = out.height = 8
          out.tint = 0xff00ff
        })
      ]
    }))
    return { ready: Effect.map(image, one => one !== undefined) }
  })
}) {}
const SwatchView = Browser.surface(Swatch, { size: [40, 8], until: swatch => swatch.ready })

it.live.each(looks)(
  "Vgpu draws shapes, images and shaders with $name", ({ settings, effect, sprite, empty }) =>
    Effect.gen(function*() {
      const failures: string[] = []
      let surface: Surface | undefined
      const { layer } = Vgpu.configure({
        ...settings,
        onError: error => { failures.push(error.message) },
        beforeRender: (_gpu, target) => { surface = target }
      })
      const element = yield* stage
      const handle = yield* Effect.provide(Browser.attach(SwatchView, element), layer)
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
const PairGame = Node.simulation(Pair)
const small = [48, 48] as const

it.live("all GPU hosts paint two nodes of one class in tree order on one surface", () =>
  Effect.gen(function*() {
    const order: number[] = []
    const seen = (x: number) => {
      order.push(x)
      return x
    }
    const shape = (x: number) => ({ x: seen(x), y: 0, width: 24, height: 48, fill: 0x0088ff })
    class PixiTile extends Node.Service<PixiTile>()("PixiTile", {
      make: ({ x }: Node.Observed<typeof Tile>) => Pixi.paint(h => h.rect("tile", shape(x)))
    }) {}
    class PixiPair extends Node.Service<PixiPair>()("PixiPair", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
        yield* Draw2D.Rect.add("Divider", { x: 24, y: 0, width: 1, height: 48, fill: "white" })
        yield* Node.follow(Tile, PixiTile)
      })
    }) {}
    class ThreeTile extends Node.Service<ThreeTile>()("ThreeTile", {
      make: ({ x }: Node.Observed<typeof Tile>) =>
        Three.paint(h => h.plane("tile", { position: [seen(x) - 12, 0, 0], scale: 10, color: 0x0088ff }))
    }) {}
    class ThreePair extends Node.Service<ThreePair>()("ThreePair", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
        yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 48, near: -5 })
        yield* Node.follow(Tile, ThreeTile)
      })
    }) {}
    class VgpuTile extends Node.Service<VgpuTile>()("VgpuTile", {
      make: ({ x }: Node.Observed<typeof Tile>) => Vgpu.paint(h => h.rect("tile", shape(x)))
    }) {}
    class VgpuPair extends Node.Service<VgpuPair>()("VgpuPair", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
        yield* Draw2D.Rect.add("Divider", { x: 24, y: 0, width: 1, height: 48, fill: "white" })
        yield* Node.follow(Tile, VgpuTile)
      })
    }) {}
    const screens = {
      Pixi: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, PixiPair, { size: small }), at), Pixi.layer),
      Three: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, ThreePair, { size: small }), at), Three.layer),
      Vgpu: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, VgpuPair, { size: small }), at), Vgpu.layer)
    }
    for (const [name, open] of Object.entries(screens)) {
      yield* Effect.scoped(Effect.gen(function*() {
        const element = yield* stage
        const handle = yield* open(element)
        // The canvas gets this size with its device, which opens after the shapes are asked for.
        yield* presentUntil(handle, () => order.length > 0 && element.querySelector("canvas")?.width === small[0])
        order.length = 0
        present(handle)
        expect(order, name).toEqual([24, 0])
        expect(element.querySelectorAll("canvas").length, name).toBe(1)
        order.length = 0
      }))
    }
  }).pipe(Effect.provide(services)))

/** Shadows below the tiles, and the same tiles once more over them. Each comes and goes by itself. */
const shown = { shadows: true, twice: false }
class PixiShadow extends Node.Service<PixiShadow>()("PixiShadow", {
  make: ({ x }: Node.Observed<typeof Tile>) => Pixi.paint(h =>
    shown.shadows ? h.rect("tile", { x, y: 4, width: 24, height: 44, fill: 0x222222 }) : null)
}) {}
class PixiTile extends Node.Service<PixiTile>()("PixiTile", {
  make: Effect.fnUntraced(function*({ x }: Node.Observed<typeof Tile>) {
    yield* Pixi.paint(h => h.rect("tile", { x, y: 0, width: 24, height: 44, fill: 0x0088ff }))
    yield* Pixi.paint(h => shown.twice ? h.rect("tile", { x, y: 0, width: 24, height: 44, fill: 0x0088ff }) : null)
  })
}) {}
class PixiTiles extends Node.Service<PixiTiles>()("PixiTiles", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
    yield* Node.follow(Tile, PixiShadow)
    yield* Node.follow(Tile, PixiTile)
  })
}) {}
class ThreeShadow extends Node.Service<ThreeShadow>()("ThreeShadow", {
  make: ({ x }: Node.Observed<typeof Tile>) => Three.paint(h =>
    shown.shadows ? h.plane("tile", { position: [x, -4, -1], color: 0x222222 }) : null)
}) {}
class ThreeTile extends Node.Service<ThreeTile>()("ThreeTile", {
  make: Effect.fnUntraced(function*({ x }: Node.Observed<typeof Tile>) {
    yield* Three.paint(h => h.plane("tile", { position: [x, 0, 0], color: 0x0088ff }))
    yield* Three.paint(h => shown.twice ? h.plane("tile", { position: [x, 0, 0], color: 0x0088ff }) : null)
  })
}) {}
class ThreeTiles extends Node.Service<ThreeTiles>()("ThreeTiles", {
  make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
    yield* Node.follow(Tile, ThreeShadow)
    yield* Node.follow(Tile, ThreeTile)
  })
}) {}

/** What is in a picture of either renderer and holds nothing itself, back to front. */
interface Item { readonly children: readonly Item[] }
const leaves = (item: Item): readonly Item[] => item.children.length === 0 ? [item] : item.children.flatMap(leaves)

it.live.each(["Pixi", "Three"] as const)("%s keeps the objects of a node while another comes and goes before it", name =>
  Effect.gen(function*() {
    Object.assign(shown, { shadows: true, twice: false })
    let picture: Item | undefined
    const beforeRender = (top: Item) => { picture = top }
    const element = yield* stage
    const handle = yield* name === "Pixi"
      ? Effect.provide(Browser.attach(Browser.game(PairGame, PixiTiles, { size: small }), element), Pixi.configure({ beforeRender }).layer)
      : Effect.provide(Browser.attach(Browser.game(PairGame, ThreeTiles, { size: small }), element), Three.configure({ beforeRender }).layer)
    const drawn = () => {
      present(handle)
      return leaves(picture!)
    }
    yield* presentUntil(handle, () => picture !== undefined && leaves(picture).length === 4)
    const [under, , right, left] = leaves(picture!)
    shown.shadows = false
    const alone = drawn()
    expect(alone.length).toBe(2)
    expect(alone[0]).toBe(right)
    expect(alone[1]).toBe(left)
    shown.shadows = true
    const back = drawn()
    expect(back[0]).not.toBe(under)
    expect(back[2]).toBe(right)
    expect(back[3]).toBe(left)
    // What each tile draws once more has the same key, and an object of its own.
    shown.twice = true
    const [, , first, second, third, fourth] = drawn()
    expect(first).toBe(right)
    expect(third).toBe(left)
    expect(new Set([first, second, third, fourth]).size).toBe(4)
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a picture can switch from Three to Canvas without replacing the overview beside it", () =>
  Effect.gen(function*() {
    let starts = 0
    class Table extends Node.Service<Table>()("Table", { make: () => Effect.sync(() => ({ start: ++starts })) }) {}
    const TableGame = Node.simulation(Table)
    class Deep extends Node.Service<Deep>()("Deep", {
      make: Effect.fnUntraced(function*() {
        yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: 48, near: -5 })
        yield* Draw3D.Plane.add("Tile", { scale: 12, color: 0xff0000 })
      })
    }) {}
    class Flat extends Node.Service<Flat>()("Flat", {
      make: ({ name }: { readonly name: string }) => Canvas.paint(h => Effect.map(Node.tick, tick => h.paint("table", ctx => {
        ctx.canvas.dataset["name"] = name
        ctx.canvas.dataset["tick"] = String(tick)
      })))
    }) {}
    class Lobby extends Node.Service<Lobby>()("Lobby", {
      make: Effect.fnUntraced(function*() {
        yield* Session.add("Table", TableGame)
        const deep = yield* Node.group("Deep", Deep), flat = yield* Node.group("Flat", Flat)
        yield* deep.spawn()
        yield* flat.spawn({ name: "overview" })
        return { flatten: Effect.andThen(deep.free(), flat.spawn({ name: "board" })) }
      })
    }) {}
    const DeepView = Browser.surface(Deep, { size: [96, 48] }), FlatView = Browser.surface(Flat, { size: [96, 48] })
    const LobbyView = Browser.node(Lobby, (h, lobby) => h.main(
      ...h.nodes(DeepView, FlatView),
      h.button.on("click", lobby.flatten).children("Switch")
    ))
    const element = yield* stage
    const handle = yield* Browser.attach(LobbyView, element)
    const canvases = () => Array.from(element.querySelectorAll("canvas"))
    const named = (name: string) => canvases().find(canvas => canvas.dataset["name"] === name)
    const red = (canvas: HTMLCanvasElement) => {
      const gl = canvas.getContext("webgl2")
      const pixel = new Uint8Array(4)
      gl?.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0] === 255 && pixel[1] === 0
    }
    yield* presentUntil(handle, () => named("overview") !== undefined && red(canvases()[0]!))
    const [first] = canvases(), overview = named("overview")!
    expect(overview.dataset["tick"]).toBe(String(handle.page.tick))
    element.querySelector("button")!.click()
    yield* handle.tick
    yield* presentUntil(handle, () => named("board") !== undefined)
    expect(first!.isConnected).toBe(false)
    expect(named("overview")).toBe(overview)
    expect(named("board")!.dataset["tick"]).toBe(overview.dataset["tick"])
    expect(starts).toBe(1)
  }).pipe(
    Effect.scoped, Effect.provide([services, Canvas.layer, Three.configure({ preserveDrawingBuffer: true }).layer])
  ))
