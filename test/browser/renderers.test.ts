import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import { Node, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { run as webgl } from "../pixi-three.browser.ts"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"
import { guard } from "../../packages/arcadekit/test/browser/guard.ts"
import { census, devices } from "../../packages/gpu/test/browser/gpu-pictures.ts"

guard()

it.live.each(["Pixi", "Three"] as const)("%s restores WebGL resources after repeated context loss", name =>
  Effect.gen(function*() {
    expect(yield* webgl(name)).toEqual({ x: 152, cycles: 5 })
  }))

/** The pixels of a canvas with how much they cover, in the task that drew it. */
function look(canvas: HTMLCanvasElement) {
  const copy = document.createElement("canvas"), ctx = copy.getContext("2d")!
  copy.width = canvas.width
  copy.height = canvas.height
  ctx.drawImage(canvas, 0, 0)
  return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data]
}
const red = [255, 0, 0, 255], lime = [0, 255, 0, 255], blue = [0, 0, 255, 255]

it.live("Gpu replaces lost devices and releases the remounted host", () => Effect.gen(function*() {
  const opened = devices(), all = census(), cycles = 5
  let x = 0
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Rect.add("Sky", { x: 0, y: 0, width: 64, height: 64, fill: "blue" })
      yield* Draw2D.Rect.add("Marker", { x: Effect.sync(() => x), y: 0, width: 16, height: 64, fill: "red" })
    })
  }) {}
  const { layer } = Gpu.configure({ pixelRatio: 2 }), FieldView = Browser.surface(Field, { size: [64, 64] })
  for (const mount of [1, 2]) {
    yield* Effect.scoped(Effect.gen(function*() {
      const element = yield* stage, handle = yield* Effect.provide(Browser.attach(FieldView, element), layer)
      const canvas = () => element.querySelector("canvas")
      const shows = (at: number, color: readonly number[]) => canvas()?.width === 128 && look(canvas()!)(at, 64).join() === color.join()
      x = 0
      yield* presentUntil(handle, () => shows(8, red) && shows(72, blue))
      for (let i = 0; mount === 1 && i < cycles; i++) {
        const lost = opened.at(-1)!
        lost.destroy()
        yield* Effect.promise(() => lost.lost)
        yield* handle.tick
        x = 32 - x
        yield* presentUntil(handle, () => shows(2 * x + 8, red) && shows(72 - 2 * x, blue))
        expect(opened).toHaveLength(i + 2)
      }
    }))
    expect(all.things).toBe(0)
  }
  expect(opened).toHaveLength(cycles + 2)
}).pipe(Effect.provide(services)))

/** A red wall of Three.js behind a bar of the plane. */
class Wall extends Node.Service<Wall>()("Wall", {
  make: Effect.fnUntraced(function*() {
    yield* Draw3D.Camera.add("Eye", { projection: "orthographic", height: 64, near: -5 })
    yield* Draw3D.Plane.add("Wall", { scale: 200, color: 0xff0000 })
    yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 64, height: 16, fill: "lime" })
  })
}) {}
const WallView = Browser.surface(Wall, { size: [64, 64] })

it.live("Gpu draws the plane over a world of Three when its background is transparent", () => Effect.gen(function*() {
  const element = yield* stage, plane = Gpu.configure({ background: "transparent" }).layer
  const handle = yield* Effect.provide(Browser.attach(WallView, element), Layer.merge(Three.layer, plane))
  const canvases = () => [...element.querySelectorAll("canvas")]
  yield* presentUntil(handle, () => canvases().length === 2 && canvases().every(canvas => look(canvas)(8, 8)[3] === 255))
  const [world, above] = canvases().map(look)
  expect([world!(8, 8), world!(8, 40)]).toEqual([red, red])
  expect([above!(8, 8), above!(8, 40)]).toEqual([lime, [0, 0, 0, 0]])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([{}, { background: 0x102030 }])("Gpu does not hide a world of Three behind the background of %o", settings => Effect.gen(function*() {
  const run = Browser.run(WallView, yield* stage).pipe(Effect.provide(Layer.merge(Three.layer, Gpu.configure(settings).layer)))
  const exit = yield* Effect.exit(run)
  expect(Exit.isFailure(exit) && String((Cause.squash(exit.cause) as Error).cause)).toContain("would hide what is drawn in space")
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
    class GpuTile extends Node.Service<GpuTile>()("GpuTile", {
      make: ({ x }: Node.Observed<typeof Tile>) =>
        Draw2D.Rect.add("Tile", { x: Effect.sync(() => seen(x)), y: 0, width: 24, height: 48, fill: "#08f" })
    }) {}
    class GpuPair extends Node.Service<GpuPair>()("GpuPair", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Pair>) {
        yield* Draw2D.Rect.add("Divider", { x: 24, y: 0, width: 1, height: 48, fill: "white" })
        yield* Node.follow(Tile, GpuTile)
      })
    }) {}
    const screens = {
      Pixi: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, PixiPair, { size: small }), at), Pixi.layer),
      Three: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, ThreePair, { size: small }), at), Three.layer),
      Gpu: (at: Element) => Effect.provide(Browser.attach(Browser.game(PairGame, GpuPair, { size: small }), at), Gpu.layer)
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
