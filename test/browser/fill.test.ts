/** Views that fill their element: the size a view draws at, its pixels, the pointer over it and what the page gives. */
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { cdp } from "vitest/browser"
import { Input, Node, Player } from "arcadekit"
import { Browser, Canvas, Renderer } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Vgpu } from "@arcadekit/vgpu"
import { present, presentUntil, services } from "../surfaces.ts"

type Size = readonly [number, number]
const renderers = ["Canvas", "Pixi", "Three", "Gpu", "Vgpu"] as const
type Name = typeof renderers[number]

const Pad = Input.actions("Fill", {
  X: Input.axis([Input.pointer("x", { surface: true })]),
  Y: Input.axis([Input.pointer("y", { surface: true })]),
  Hold: Input.button([Input.press({ surface: true })])
})
/** What the page hears of the pointer. */
class Board extends Node.Service<Board>()("Board", {
  make: Effect.fnUntraced(function*() {
    const pointer = yield* Node.state({ x: 0, y: 0, held: false })
    const presses = yield* Node.state(0)
    yield* Node.connect(Node.pressed(Pad.Hold), () => presses.update(n => n + 1))
    yield* Node.process(Effect.gen(function*() {
      const { X, Y, Hold } = yield* Node.input(Pad, Player.Id.make("0"))
      yield* pointer.set({ x: X, y: Y, held: Hold })
    }))
    return { heard: Effect.map(Effect.all([pointer.get, presses.get]), ([at, count]) => ({ ...at, presses: count })) }
  })
}) {}

/** Green all over with a red corner at the bottom right, so a picture says what size it was drawn for. */
const boards = {
  Canvas: (settings: Renderer.Resolution, seen: (size: Size) => void) =>
    Canvas.configure(settings).node(Board, { size: "fill" }, h => {
      const [width, height] = h.size
      seen(h.size)
      return [
        h.rect("ground", { x: 0, y: 0, width, height, fill: "#00ff00" }),
        h.rect("corner", { x: width - 20, y: height - 20, width: 20, height: 20, fill: "#ff0000" })
      ]
    }),
  Pixi: (settings: Renderer.Resolution, seen: (size: Size) => void) =>
    Pixi.configure(settings).node(Board, { size: "fill" }, h => {
      const [width, height] = h.size
      seen(h.size)
      return [
        h.rect("ground", { x: 0, y: 0, width, height, fill: 0x00ff00 }),
        h.rect("corner", { x: width - 20, y: height - 20, width: 20, height: 20, fill: 0xff0000 })
      ]
    }),
  Three: (settings: Renderer.Resolution, seen: (size: Size) => void) =>
    Three.configure(settings).node(Board, { size: "fill" }, h => {
      const [width, height] = h.size
      seen(h.size)
      return h.group("board",
        h.camera("eye", { projection: "orthographic", height }),
        h.plane("ground", { scale: [width, height, 1], color: 0x00ff00 }),
        h.plane("corner", { position: [width / 2 - 10, 10 - height / 2, 1], scale: 20, color: 0xff0000 }))
    }),
  Vgpu: (settings: Renderer.Resolution, seen: (size: Size) => void) =>
    Vgpu.configure(settings).node(Board, { size: "fill" }, h => {
      const [width, height] = h.size
      seen(h.size)
      return [
        h.rect("ground", { x: 0, y: 0, width, height, fill: 0x00ff00 }),
        h.rect("corner", { x: width - 20, y: height - 20, width: 20, height: 20, fill: 0xff0000 })
      ]
    })
}

const world = Gpu.given({ camera: Gpu.eye(), sheets: Gpu.list({ at: "vec3f", size: "vec3f", color: "color" }) })
const sheets = Gpu.thing({ each: world.sheets, shape: Gpu.square(), color: ({ each }) => Gpu.wgsl`${each.color}` })
const sheetsPicture = Gpu.picture({ given: world, sees: { camera: [sheets] }, show: world.camera })
/** The same board with nodes that draw themselves. */
const gpuBoard = (settings: Renderer.Resolution, seen: (size: Size) => void) => Effect.gen(function*() {
  const gpu = Gpu.configure(settings), loaded = yield* gpu.load(sheetsPicture)
  let [width, height]: Size = [1, 1]
  class GpuBoard extends Node.Service<GpuBoard>()("GpuBoard", {
    make: Effect.fnUntraced(function*() {
      yield* Renderer.nodes(Gpu.Gpu3D).draw((_, __, { size }) => {
        seen([width, height] = size)
        return null
      })
      yield* Gpu.show(loaded, {
        camera: Effect.sync(() => ({
          eye: [0, 0, 10], target: [0, 0, 0], near: 1, far: 100, projection: { kind: "orthographic", height }
        })),
        sheets: Effect.sync(() => [
          { at: [0, 0, 0], size: [width, height, 1], color: 0x00ff00 },
          { at: [width / 2 - 10, 10 - height / 2, 1], size: [20, 20, 1], color: 0xff0000 }
        ])
      })
      return yield* Board.add("Board")
    })
  }) {}
  return { view: Browser.surface(GpuBoard, { size: "fill" }), layer: gpu.layer }
})
const boardOf = (name: Name, settings: Renderer.Resolution, seen: (size: Size) => void) =>
  name === "Gpu" ? gpuBoard(settings, seen) : Effect.succeed({ view: boards[name](settings, seen), layer: Gpu.layer })

/** An element at a known place of the page. */
const mount = (css = "width:240px;height:120px") => Effect.acquireRelease(Effect.sync(() => {
  const element = document.createElement("div")
  element.style.cssText = `position:fixed;left:20px;top:10px;${css}`
  document.body.append(element)
  return element
}), element => Effect.sync(() => element.remove()))

const styled = (css: string) => Effect.acquireRelease(Effect.sync(() => {
  const sheet = document.createElement("style")
  sheet.textContent = css
  document.head.append(sheet)
}), () => Effect.sync(() => document.head.lastElementChild!.remove()))

const green = [0, 255, 0], red = [255, 0, 0]
/** The buffer of a canvas and two of its pixels, read in the task that drew it, before the page takes the picture. */
function look(canvas: HTMLCanvasElement, ratio = 1) {
  const copy = document.createElement("canvas")
  copy.width = canvas.width
  copy.height = canvas.height
  const ctx = copy.getContext("2d")!
  ctx.drawImage(canvas, 0, 0)
  const at = (x: number, y: number) => [...ctx.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.slice(0, 3)]
  return {
    buffer: [canvas.width, canvas.height],
    middle: at(canvas.width / 2, canvas.height / 2),
    corner: at(canvas.width - 10 * ratio, canvas.height - 10 * ratio)
  }
}

/**
 * Change the page and look at the canvas in the same display frame, after the layout and right before the browser
 * paints it. An observer made after the host's hears of a new size after the host did.
 */
const changed = <A>(canvas: HTMLCanvasElement, change: () => void, read: () => A) =>
  Effect.callback<A>(resume => {
    let started = false
    const observer = new ResizeObserver(() => {
      if (!started) {
        started = true
        setTimeout(change)
        return
      }
      observer.disconnect()
      resume(Effect.succeed(read()))
    })
    observer.observe(canvas)
    return Effect.sync(() => observer.disconnect())
  })

const frame = Effect.callback<void>(resume => {
  requestAnimationFrame(() => setTimeout(() => resume(Effect.void)))
})

/** One board on a page, ticked and drawn by hand. */
const opened = (name: Name, settings: Renderer.Resolution, css?: string) => Effect.gen(function*() {
  let size: Size = [0, 0]
  const element = yield* mount(css)
  const { view, layer } = yield* boardOf(name, settings, next => { size = next })
  const handle = yield* Effect.provide(Browser.attach(view, element, { actions: [Pad] }), layer)
  /** The size the view was given in what `run` does, and zero when nothing was drawn. */
  const given = (run: () => void) => {
    size = [0, 0]
    run()
    return size
  }
  /** Draw until the device is open, which a WebGL one is some time after it gave the canvas a size. */
  const drawn = Effect.suspend(() => {
    size = [0, 0]
    return presentUntil(handle, () => size[0] > 0)
  })
  const heard = Effect.map(handle.tick, () => handle.read(board => board.heard))
  return {
    element, handle, given, drawn, heard, forget: () => { size = [0, 0] },
    /** It is there from the first frame that has something to draw. */
    get canvas() { return element.querySelector("canvas")! },
    get size() { return size }
  }
})

const mouse = (type: string, x: number, y: number, buttons = 0) =>
  Effect.promise(() => cdp().send("Input.dispatchMouseEvent", {
    type, x, y, buttons, ...(type !== "mouseMoved" && { button: "left", clickCount: 1 })
  } as never))

afterEach(() => { vi.restoreAllMocks() })

it.live.each(renderers)("%s follows its element: h.size, the drawing buffer and a pointer that did not move", name =>
  Effect.gen(function*() {
    const ratio = 1.5
    const page = yield* opened(name, { pixelRatio: 2, resolution: () => 0.75 })
    const { element, handle } = page
    yield* page.drawn
    const { canvas } = page
    expect(page.given(() => present(handle))).toEqual([240, 120])
    expect(look(canvas, ratio)).toEqual({ buffer: [360, 180], middle: green, corner: red })

    // At 60, 30 inside the element.
    yield* mouse("mouseMoved", 80, 40)
    yield* mouse("mousePressed", 80, 40, 1)
    let heard = yield* page.heard
    expect(heard).toMatchObject({ held: true, presses: 1 })
    expect([heard.x, heard.y].map(at => at.toFixed(2))).toEqual(["-0.50", "-0.50"])

    page.forget()
    const next = yield* changed(canvas, () => {
      element.style.width = "480px"
      element.style.height = "200px"
    }, () => ({ size: page.size, ...look(canvas, ratio) }))
    expect(next).toEqual({ size: [480, 200], buffer: [720, 300], middle: green, corner: red })

    // The same place of the page is another part of the picture now, and the button is still held.
    heard = yield* page.heard
    expect(page.size).toEqual([480, 200])
    expect(heard).toMatchObject({ held: true, presses: 1 })
    expect([heard.x, heard.y].map(at => at.toFixed(2))).toEqual(["-0.75", "-0.70"])
    yield* mouse("mouseMoved", 380, 160, 1)
    yield* mouse("mouseReleased", 380, 160)
    heard = yield* page.heard
    expect(heard).toMatchObject({ held: false, presses: 1 })
    expect([heard.x, heard.y].map(at => at.toFixed(2))).toEqual(["0.50", "0.50"])

    // The mouse rests now. It stays over the canvas, and then the canvas shrinks away from under it.
    yield* changed(canvas, () => { element.style.width = "400px" }, () => {})
    heard = yield* page.heard
    expect([heard.x, heard.y].map(at => at.toFixed(2))).toEqual(["0.80", "0.50"])
    yield* changed(canvas, () => { element.style.width = "300px" }, () => {})
    expect(yield* page.heard).toMatchObject({ x: 0, y: 0, held: false, presses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(renderers)("%s shows a whole picture in every frame of a resize", name => Effect.gen(function*() {
  const element = yield* mount(), { view, layer } = yield* boardOf(name, {}, () => {})
  yield* Effect.forkScoped(Effect.provide(Browser.run(view, element, { actions: [Pad] }), layer))
  yield* Effect.promise(() => vi.waitFor(() => expect(element.querySelector("canvas")?.width).toBe(240)))
  const canvas = element.querySelector("canvas")!
  yield* frame
  const frames = yield* Effect.callback<ReturnType<typeof look>[]>(resume => {
    const frames: ReturnType<typeof look>[] = []
    let started = false
    const observer = new ResizeObserver(() => {
      if (started) frames.push(look(canvas))
      started = true
      if (frames.length === 12) return resume(Effect.succeed(frames))
      requestAnimationFrame(() => { element.style.width = `${240 + 10 * (frames.length + 1)}px` })
    })
    observer.observe(canvas)
    return Effect.sync(() => observer.disconnect())
  })
  expect(frames).toEqual(Array.from({ length: 12 }, (_, i) => (
    { buffer: [250 + 10 * i, 120], middle: green, corner: red }
  )))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(renderers)("%s has the display's own pixels unless it is given a ratio", name => Effect.gen(function*() {
  const display = vi.spyOn(window, "devicePixelRatio", "get").mockReturnValue(1.5)
  const own = yield* opened(name, {}, "width:241px;height:121px")
  yield* own.drawn
  expect(look(own.canvas, 1.5)).toEqual({ buffer: [362, 182], middle: green, corner: red })
  // A window that moves to another display keeps its size and has other pixels.
  display.mockReturnValue(2)
  present(own.handle)
  expect(look(own.canvas, 2)).toEqual({ buffer: [482, 242], middle: green, corner: red })

  const fixed = yield* opened(name, { pixelRatio: 1 })
  yield* fixed.drawn
  expect(look(fixed.canvas)).toEqual({ buffer: [240, 120], middle: green, corner: red })
}).pipe(Effect.scoped, Effect.provide(services)))

const layouts = [
  { page: "an element with a size", canvas: "", size: [240, 120] },
  { page: "an element without a height", element: "width:240px", canvas: "", size: [240, 120] },
  { page: "an element that shrinks to its content", element: "", canvas: "", size: [300, 150] },
  { page: "a flex box", element: "display:flex;width:240px;height:120px", canvas: "", size: [240, 120] },
  { page: "a share of a flex box", element: "display:flex;width:240px;height:120px", canvas: "flex:1", size: [240, 120] },
  { page: "a column", element: "display:flex;flex-direction:column;width:240px;height:120px", canvas: "flex:1",
    size: [240, 120] },
  { page: "a grid", element: "display:grid;width:240px;height:120px", canvas: "", size: [240, 120] },
  { page: "a shape", element: "width:240px", canvas: "aspect-ratio:4/3", size: [240, 180] },
  { page: "a height", canvas: "height:50px", size: [240, 50] },
  { page: "a height and a shape", canvas: "height:60px;aspect-ratio:3", size: [180, 60] },
  { page: "a border and a padding", canvas: "box-sizing:border-box;border:5px solid;padding:10px 5px", size: [220, 90] },
  { page: "a fraction of a pixel", element: "width:240.5px;height:120.25px", canvas: "", size: [240.5, 120.25] },
  { page: "the whole window", canvas: "position:fixed;inset:0", size: "window" }
] as const

it.live.each(layouts)("a view takes the size of $page and keeps it", ({ canvas: css, size, ...given }) =>
  Effect.gen(function*() {
    yield* styled(`canvas { ${css} }`)
    const expected = size === "window" ? [window.innerWidth, window.innerHeight] : size
    const page = yield* opened("Canvas", { pixelRatio: 3 }, "element" in given ? given.element : undefined)
    // The first draw knows the size already, so nothing is drawn for another one.
    // A buffer three times as large must not make the element any larger.
    for (let i = 0; i < 3; i++) {
      expect(page.given(() => present(page.handle))).toEqual(expected)
      yield* frame
    }
    expect([page.canvas.width, page.canvas.height]).toEqual(expected.map(length => Math.round(length * 3)))
  }).pipe(Effect.scoped, Effect.provide(services)))

/** What shows how large it is, and how large its canvas is. */
class Sheet extends Node.Service<Sheet>()("Sheet", {
  make: () => Canvas.paint(h => h.rect("ground", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#00ff00" }))
}) {}
const boxOf = (element: Element) => element.querySelector<HTMLElement>("[data-arcadekit-surface]")!
const rectOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect()
  return [x, y, width, height].map(n => Math.round(n * 100) / 100)
}
const lying = (element: HTMLElement, layer: ReturnType<typeof Canvas.configure>["layer"], size: Renderer.PanelSize) =>
  Effect.gen(function*() {
    const handle = yield* Effect.provide(Browser.attach(Browser.surface(Sheet, { size }), element), layer)
    yield* presentUntil(handle, () => element.querySelector("canvas") !== null)
    for (let i = 0; i < 3; i++) {
      present(handle)
      yield* frame
    }
    return element.querySelector("canvas")!
  })

it.live.each(layouts)("a surface of nodes takes the size of $page and keeps it", ({ canvas: css, size, ...given }) =>
  Effect.gen(function*() {
    yield* styled(`[data-arcadekit-surface] { ${css} }`)
    const expected = size === "window" ? [window.innerWidth, window.innerHeight] : size
    const element = yield* mount("element" in given ? given.element : undefined)
    const canvas = yield* lying(element, Canvas.configure({ pixelRatio: 3 }).layer, "fill")
    expect(rectOf(canvas).slice(2)).toEqual(expected)
    expect([canvas.width, canvas.height]).toEqual(expected.map(length => Math.round(length * 3)))
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([
  { css: "" }, { css: "width:160px" }, { css: "height:60px" }, { css: "width:200px;height:50px" }, { css: "width:100%" },
  { css: "max-width:100%", around: "width:120px" }, { css: "border:5px solid;padding:10px 4px" },
  { css: "box-sizing:border-box;width:160px;border:5px solid;padding:10px 4px" },
  { css: "display:block;margin:0 auto" }, { css: "", around: "width:640px;text-align:center" },
  { css: "display:none" }, { css: "position:absolute;right:0" }, { css: "aspect-ratio:1;width:80px" }
])("a surface of a fixed size lies on the page as a canvas of that size does: $css $around", ({ css, around }) =>
  Effect.gen(function*() {
    yield* styled(`[data-arcadekit-surface], .plain { ${css} }`)
    const plain = yield* mount(around ?? "width:400px;height:300px"), other = document.createElement("canvas")
    other.className = "plain"
    ;[other.width, other.height] = [320, 180]
    plain.append(other)
    // A buffer twice as large does not make it any larger.
    const element = yield* mount(around ?? "width:400px;height:300px")
    const canvas = yield* lying(element, Canvas.configure({ pixelRatio: 2 }).layer, [320, 180])
    expect(rectOf(boxOf(element))).toEqual(rectOf(other))
    expect([canvas.width, canvas.height]).toEqual([640, 360])
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a pointer is read inside the border and the padding of a canvas, under a transform too", () =>
  Effect.gen(function*() {
    yield* styled("canvas { box-sizing:border-box; border:5px solid; padding:10px 5px }")
    const page = yield* opened("Canvas", {}, "width:240px;height:120px;transform:scale(2);transform-origin:0 0")
    present(page.handle)
    // The picture is 220 by 90 units at 10, 15, and each unit is two pixels of the page.
    yield* mouse("mouseMoved", 20 + 2 * (10 + 55), 10 + 2 * (15 + 45))
    const heard = yield* page.heard
    expect([heard.x, heard.y].map(at => at.toFixed(2))).toEqual(["-0.50", "0.00"])
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a pointer that left the game with the focus is not pressed again by a resize", () => Effect.gen(function*() {
  const page = yield* opened("Canvas", {})
  present(page.handle)
  yield* mouse("mousePressed", 80, 40, 1)
  expect(yield* page.heard).toMatchObject({ held: true, presses: 1 })
  window.dispatchEvent(new Event("blur"))
  expect(yield* page.heard).toMatchObject({ held: false })
  yield* changed(page.canvas, () => { page.element.style.width = "300px" }, () => {})
  expect(yield* page.heard).toMatchObject({ held: false, presses: 1 })
  yield* mouse("mouseReleased", 80, 40)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(renderers)("%s waits for a hidden element and keeps its picture while it is hidden again", name =>
  Effect.gen(function*() {
    const page = yield* opened(name, {}, "display:none;width:240px;height:120px")
    for (let i = 0; i < 3; i++) {
      expect(page.given(() => present(page.handle))).toEqual([0, 0])
      yield* frame
    }
    page.element.style.display = "block"
    yield* page.drawn
    page.element.style.display = "none"
    yield* frame
    expect(page.given(() => present(page.handle))).toEqual([240, 120])
    const shown = yield* changed(page.canvas, () => {
      page.element.style.width = "300px"
      page.element.style.display = "block"
    }, () => look(page.canvas))
    expect(shown).toEqual({ buffer: [300, 120], middle: green, corner: red })
  }).pipe(Effect.scoped, Effect.provide(services)))

class Tile extends Node.Service<Tile>()("Tile", {
  make: ({ name }: { readonly name: string }) => Effect.succeed({ name })
}) {}
class Floor extends Node.Service<Floor>()("Floor", {
  make: Effect.fnUntraced(function*() {
    yield* Tile.add("Left", { name: "left" })
    yield* Tile.add("Right", { name: "right" })
  })
}) {}

it.live.each(["alone", "inside an HTML view"])("a view draws its children for the size of its element, %s", where =>
  Effect.gen(function*() {
    const drawn = new Map<string, Size>()
    const TileView = Canvas.node(Tile, (h, { name }) => h.paint("tile", () => { drawn.set(name, h.size) }))
    const FloorView = Canvas.node(Floor, { size: "fill" }, h => h.nodes(TileView))
    const element = yield* mount()
    const handle = where === "alone" ? yield* Browser.attach(FloorView, element)
      : yield* Browser.attach(Browser.node(Floor, h => h.viewport(FloorView)), element)
    present(handle)
    const at = (size: Size) => new Map([["left", size], ["right", size]])
    expect(drawn).toEqual(at([240, 120]))
    drawn.clear()
    yield* changed(element.querySelector("canvas")!, () => { element.style.width = "430px" }, () => {})
    expect(drawn).toEqual(at([430, 120]))
    drawn.clear()
    yield* handle.tick
    present(handle)
    expect(drawn).toEqual(at([430, 120]))
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a crossfade goes on through a resize", () => Effect.gen(function*() {
  class Tint extends Node.Service<Tint>()("Tint", {
    make: ({ color }: { readonly color: string }) => Effect.succeed({ color })
  }) {}
  class Show extends Node.Service<Show>()("Show", {
    make: Effect.fnUntraced(function*() {
      const tint = yield* Node.group("Tint", Tint)
      yield* tint.spawn({ color: "#ff0000" })
      return { next: Effect.andThen(tint.free(() => true), tint.spawn({ color: "#0000ff" })) }
    })
  }) {}
  const TintView = Canvas.node(Tint, (h, { color }) =>
    h.rect("tint", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: color }))
  const Picture = Canvas.node(Show, { size: "fill", crossfadeMs: 1000 }, h => h.nodes(TintView))
  const ShowView = Browser.node(Show, (h, { next }) => h.div.attrs({ style: "height:100%" }).children(
    h.button.on("click", next).children("Next"), h.viewport(Picture)))
  const element = yield* mount()
  const handle = yield* Browser.attach(ShowView, element)
  const canvas = element.querySelector("canvas")!
  present(handle, 0)
  element.querySelector("button")!.click()
  yield* handle.tick
  present(handle, 0)
  present(handle, 500)
  const half = (x: number) => {
    const [r, , b] = canvas.getContext("2d")!.getImageData(x, 40, 1, 1).data
    return r! > 100 && r! < 155 && b! > 100 && b! < 155
  }
  expect(half(200)).toBe(true)
  // The old picture covers the new size as well, so the part that was not there before fades like the rest.
  expect(yield* changed(canvas, () => { element.style.width = "480px" }, () => [canvas.width, half(20), half(440)]))
    .toEqual([480, true, true])
  present(handle, 1000)
  expect([...canvas.getContext("2d")!.getImageData(440, 40, 1, 1).data]).toEqual([0, 0, 255, 255])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(["Pixi", "Three"] as const)("%s comes back at the size its element got while the context was lost", name =>
  Effect.gen(function*() {
    const page = yield* opened(name, {})
    yield* page.drawn
    const loss = page.canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!
    const heard = (type: string) => Effect.callback<void>(resume => {
      page.canvas.addEventListener(type, () => setTimeout(() => resume(Effect.void), 80), { once: true })
      if (type === "webglcontextlost") loss.loseContext()
      else loss.restoreContext()
    })
    yield* heard("webglcontextlost")
    yield* changed(page.canvas, () => { page.element.style.width = "300px" }, () => {})
    yield* heard("webglcontextrestored")
    present(page.handle)
    expect(look(page.canvas)).toEqual({ buffer: [300, 120], middle: green, corner: red })
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu comes back at the size of its element on a new device", () => Effect.gen(function*() {
  const devices: { readonly gpu: { destroy(): void } }[] = []
  const page = yield* opened("Vgpu", {
    beforeRender: (gpu: { readonly gpu: { destroy(): void } }) => { if (devices.at(-1) !== gpu) devices.push(gpu) }
  } as Vgpu.Settings)
  yield* presentUntil(page.handle, () => devices.length === 1)
  yield* changed(page.canvas, () => { page.element.style.width = "300px" }, () => {})
  devices[0]!.gpu.destroy()
  yield* presentUntil(page.handle, () => devices.length === 2)
  present(page.handle)
  expect(look(page.canvas)).toEqual({ buffer: [300, 120], middle: green, corner: red })
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a renderer that cannot follow its element says so", () => Effect.gen(function*() {
  const Fixed = Renderer.define({ draw: {}, open: () => Effect.succeed({ present() {} }) })
  const element = yield* mount()
  const run = (size: Size | "fill") => Browser.run(Fixed.node(Floor, { size }, () => null), element)
  const failed = yield* Effect.flip(run("fill"))
  expect(failed).toBeInstanceOf(Renderer.Unavailable)
  expect(failed.message).toBe(
    "Unable to initialize Floor: This renderer cannot follow the size of its element. " +
    "Give the view a fixed size, such as [1280, 720]"
  )
  // A fixed size asks nothing new of it.
  expect(yield* Effect.timeoutOption(run([48, 48]), "200 millis")).toMatchObject({ _tag: "None" })
  expect(() => run("full" as "fill")).toThrow(RangeError)
}).pipe(Effect.scoped, Effect.provide(services)))
