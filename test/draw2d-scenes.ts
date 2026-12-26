/** What every renderer of `Draw2D` has to draw as a canvas does, and how to compare them. */
import { Effect, Layer } from "effect"
import { Node, Node2D } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { presentUntil, services, stage } from "./surfaces.ts"

export const size = [200, 160] as const

/** Four colours, so a part of it tells which part it is. */
export function tiles() {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = canvas.height = 16
  ;["#ff0000", "#00ff00", "#0000ff", "#ffff00"].forEach((color, i) => {
    ctx.fillStyle = color
    ctx.fillRect(8 * (i % 2), 8 * (i >> 1), 8, 8)
  })
  return canvas
}

/** One white pixel with nothing around it, which shows dark edges when it is not mixed well. */
function spot() {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = canvas.height = 4
  ctx.fillStyle = "white"
  ctx.fillRect(1, 1, 2, 2)
  return canvas
}

/** The pixels of the only canvas in an element, over black. Before the first drawing there is no canvas, and all is black. */
export function pixels(element: Element, colorSpace: PredefinedColorSpace = "srgb") {
  const from = element.querySelector("canvas"), to = document.createElement("canvas")
  to.width = from?.width ?? size[0]
  to.height = from?.height ?? size[1]
  const ctx = to.getContext("2d", { colorSpace })!
  ctx.fillRect(0, 0, to.width, to.height)
  if (from) ctx.drawImage(from, 0, 0)
  const { data } = ctx.getImageData(0, 0, to.width, to.height)
  return { data, at: (x: number, y: number) => [...data.slice((y * to.width + x) * 4, (y * to.width + x) * 4 + 3)] }
}
export type Pixels = ReturnType<typeof pixels>

/**
 * The part of the pixels that are outside of the colours around that place in the first picture, and the part of that
 * picture that is not black. Renderers smooth an edge in their own ways, which also depends on the fonts of the computer,
 * so what is on an edge may be anything between its two sides.
 */
export function apart(a: Pixels, b: Pixels) {
  const [width, height] = size, all = width * height
  const like = (x: number, y: number) => [0, 1, 2].every(c => {
    let low = 255, high = 0
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++) {
      for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
        const n = a.data[4 * (v * width + u) + c]!
        low = Math.min(low, n)
        high = Math.max(high, n)
      }
    }
    const n = b.data[4 * (y * width + x) + c]!
    return n >= low - 32 && n <= high + 32
  })
  let other = 0, drawn = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = 4 * (y * width + x)
      if (!like(x, y)) other++
      if (a.data[at]! + a.data[at + 1]! + a.data[at + 2]! > 48) drawn++
    }
  }
  return { other: other / all, drawn: drawn / all }
}

/** Draw a node that has no game with one renderer, and give what is on the screen. */
export const shown = (type: any, renderer: Layer.Layer<any>) => Effect.scoped(Effect.gen(function*() {
  const element = yield* stage
  const handle = yield* Browser.attach(Browser.surface(type, { size }) as any, element) as any
  // Particles are born with the ticks, and nothing else in these scenes moves.
  for (let i = 0; i < 6; i++) yield* handle.tick
  const drawn = () => { const { data } = pixels(element); return data.some((n, i) => i % 4 < 3 && n > 0) }
  yield* presentUntil(handle, drawn)
  return pixels(element)
})).pipe(Effect.provide(Layer.merge(services, renderer))) as Effect.Effect<Pixels>

export const scenes = {
  "shapes and colours": Effect.gen(function*() {
    yield* Draw2D.Rect.add("Named", { x: 5, y: 5, width: 40, height: 30, fill: "tomato" })
    yield* Draw2D.Rect.add("Backwards", { x: 100, y: 40, width: -30, height: -20, fill: "#0f0" })
    yield* Draw2D.Circle.add("Disc", { x: 60, y: 90, radius: 40, fill: "rgb(80, 120, 255)" })
    yield* Draw2D.Circle.add("Clear", { x: 100, y: 90, radius: 40, fill: "rgba(255, 255, 0, 0.5)" })
    yield* Draw2D.Rect.add("Faded", { x: 130, y: 10, width: 50, height: 120, fill: "white", opacity: 0.4 })
    yield* Draw2D.Rect.add("Hidden", { x: 0, y: 0, width: 200, height: 160, fill: "white", visible: false })
  }),
  // The first letter reaches out to the left, and the second has two accents.
  "text on its line": Effect.gen(function*() {
    yield* Draw2D.Text.add("Large", { x: 40, y: 80, value: "jẪg", font: "italic bold 80px serif", fill: "white" })
    yield* Draw2D.Text.add("Leaning", { x: 10, y: 125, value: "fjord\nfj", font: "italic 30px Georgia, serif", fill: "#ff8800" })
    yield* Draw2D.Text.add("Points", { x: 10, y: 150, value: "12 pt", font: "18pt monospace", fill: "aqua" })
  }),
  "pictures and parts of them": Effect.gen(function*() {
    const image = tiles()
    yield* Draw2D.Image.add("Whole", { x: 10, y: 10, width: 64, height: 48, image })
    yield* Draw2D.Sprite.add("Part", { x: 90, y: 10, width: 40, height: 80, image, region: [8, 0, 8, 8] })
    yield* Draw2D.Sprite.add("Other", { x: 10, y: 80, width: 40, height: 40, image, region: [0, 8, 8, 8] })
    yield* Draw2D.Image.add("Backwards", { x: 110, y: 150, width: -48, height: -40, image })
    yield* Draw2D.Rect.add("Light", { x: 135, y: 10, width: 60, height: 120, fill: "white" })
    yield* Draw2D.Image.add("Clear", { x: 140, y: 20, width: 50, height: 100, image: spot() })
  }),
  "a turned node under a camera, and a layer that the camera leaves alone": Effect.gen(function*() {
    class Ship extends Node.Service<Ship>()("Ship", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.place({ x: 3, y: 1, angle: 0.5 })
        // They are far smaller than a pixel is wide until the camera makes them large.
        yield* Draw2D.Circle.add("Hull", { x: 0, y: 0, radius: 1, fill: "red" })
        yield* Draw2D.Rect.add("Mast", { x: 1, y: -0.1, width: 2, height: 0.2, fill: "white" })
        yield* Draw2D.Text.add("Name", { x: -2, y: 3, value: "Ada", font: "1.5px serif", fill: "lime" })
      })
    }) {}
    class Hud extends Node.Service<Hud>()("Hud", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.layer
        yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 200, height: 20, fill: "blue" })
      })
    }) {}
    class Eye extends Node.Service<Eye>()("Eye", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.place({ x: 3, y: 2, angle: 1 })
        yield* Draw2D.Camera.add("Camera", { zoom: 24 })
      })
    }) {}
    yield* Hud.add("Hud")
    yield* Ship.add("Ship")
    yield* Eye.add("Eye")
  }),
  "particles, plain or with a picture, over each other or as light": Effect.gen(function*() {
    const still = { lifetime: [12, 12], size: [24, 12], speed: [5, 9], drag: 0.1, spin: [-0.2, 0.2] } as const
    class Source extends Node.Service<Source>()("Source", {
      make: Effect.fnUntraced(function*({ at, props }: { readonly at: Node2D.At; readonly props: Partial<Draw2D.ParticlesProps> }) {
        yield* Node2D.place(at)
        const source = yield* Draw2D.Particles.add("Source", { ...still, capacity: 40, ...props })
        yield* source.burst(20)
      })
    }) {}
    yield* Draw2D.Rect.add("Wall", { x: 0, y: 0, width: 200, height: 80, fill: "#406080" })
    yield* Source.add("Plain", { at: { x: 50, y: 80, angle: 1 }, props: { colors: [0xff4000, 0x20ff60, 0x4060ff], spread: 4, seed: 5 } })
    yield* Source.add("Pictured", { at: { x: 150, y: 50 }, props: { image: tiles(), colors: [0xffffff, 0xff80ff, 0x808080], opacity: [1, 0.5] } })
    yield* Source.add("Light", { at: { x: 100, y: 110 }, props: { blend: "add", image: spot(), colors: [0xc08040], opacity: [0.8, 0.2], seed: 9 } })
    yield* Source.add("Glow", { at: { x: 150, y: 120 }, props: { blend: "add", colors: [0x104080], opacity: [1, 0], seed: 3 } })
  })
}

export type Scene = keyof typeof scenes
export const names = Object.keys(scenes) as Scene[]

/** Draw a scene with a renderer and on a canvas, and give how much is another colour. */
export const compared = Effect.fnUntraced(function*(name: Scene, renderer: Layer.Layer<any>) {
  class Drawn extends Node.Service<Drawn>()("Drawn", { make: () => scenes[name] as Effect.Effect<void, never, never> }) {}
  return apart(yield* shown(Drawn, Canvas.layer), yield* shown(Drawn, renderer))
})
