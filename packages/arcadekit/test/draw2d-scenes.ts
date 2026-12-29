/** What every renderer of `Draw2D` has to draw as a canvas does, and how to compare them. */
import { Effect, Layer } from "effect"
import { Node, Node2D } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas, Draw2D, Renderer } from "arcadekit/browser"
import { UI } from "arcadekit/ui"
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

/** A slime, half clear below, between two others that fill their cells. A shader that looks beyond its cell finds them. */
export function slimes() {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = 48
  canvas.height = 16
  ctx.fillStyle = "#ff0000"
  ctx.fillRect(0, 0, 16, 16)
  ctx.fillStyle = "#0000ff"
  ctx.fillRect(32, 0, 16, 16)
  ctx.fillStyle = "#20c040"
  ctx.fillRect(18, 2, 12, 6)
  ctx.fillStyle = "rgba(32, 192, 64, 0.5)"
  ctx.fillRect(18, 8, 12, 6)
  return canvas
}
/**
 * The shaders that the docs show. They are defined by who draws with them, because a page with one has a WebGL context
 * more. The same text is one shader, however often it is defined.
 */
export const shaders = () => ({
  White: Draw2D.shader({
    name: "White", uniforms: { amount: "float" },
    fragment: `vec4 shade(vec2 at) {
      vec4 c = picture(at);
      return vec4(mix(c.rgb, vec3(c.a), amount), c.a);
    }`
  }),
  Outline: Draw2D.shader({
    name: "Outline", uniforms: { color: "vec3" }, reach: 1,
    fragment: `vec4 shade(vec2 at) {
      float near = max(
        max(picture(at + vec2(1, 0)).a, picture(at - vec2(1, 0)).a),
        max(picture(at + vec2(0, 1)).a, picture(at - vec2(0, 1)).a));
      vec4 c = picture(at);
      return c + vec4(color, 1) * near * (1. - c.a);
    }`
  }),
  Dissolve: Draw2D.shader({
    name: "Dissolve", uniforms: { gone: "float", ember: "vec3" },
    fragment: `float noise(vec2 cell) { return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453); }
    vec4 shade(vec2 at) {
      // From 0 to 1, for each block of 2 by 2 pixels.
      float left = noise(floor(at / 2.)) - gone * 1.1;
      vec4 c = picture(at);
      return left < 0. ? vec4(0) : left < .1 && gone > 0. ? vec4(ember * c.a, c.a) : c;
    }`
  })
})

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

type Box = Parameters<Draw2D.Vocabulary<unknown>["clip"]>[1]
const drawn = Renderer.nodes(Draw2D.Renderer2D)
/** What the vocabulary draws, for what no node of `Draw2D` shows yet. */
export const drawnBy = (make: (draw: Draw2D.Vocabulary<unknown>, key: string) => unknown) =>
  drawn.draw(({ draw }, key) => make(draw, key) as Renderer.Content<any>)

/** Some of everything, over a box and out of it. */
const all = (draw: Draw2D.Vocabulary<unknown>, { x, y, width, height }: Box, image: CanvasImageSource) => [
  draw.rect("ground", { x: x - 20, y: y - 20, width: width + 40, height: height + 40, fill: "#204060" }),
  draw.circle("disc", { x, y, radius: 14, fill: "orange" }),
  draw.rect("card", { x: x + width - 14, y: y - 6, width: 30, height: 26, fill: "teal", radius: 8, stroke: { color: "white", width: 3 } }),
  draw.text("name", { x: x - 6, y: y + height + 4, value: "Hidden", font: "bold 24px serif", fill: "lime" }),
  draw.image("tiles", { x: x + width - 20, y: y + height - 14, width: 32, height: 32, image }),
  draw.quads("light", {
    image: undefined, blend: "add", count: 2,
    write: (out, i) => Object.assign(out, { x: x + i * width - 6, y: y + height / 2, width: 12, height: 12, rotation: 0.4, tint: 0x804020, alpha: 1 })
  })
]

export const scenes = {
  "shapes and colours": Effect.gen(function*() {
    yield* Draw2D.Rect.add("Named", { x: 5, y: 5, width: 40, height: 30, fill: "tomato" })
    yield* Draw2D.Rect.add("Backwards", { x: 100, y: 40, width: -30, height: -20, fill: "#0f0" })
    yield* Draw2D.Circle.add("Disc", { x: 60, y: 90, radius: 40, fill: "rgb(80, 120, 255)" })
    yield* Draw2D.Circle.add("Clear", { x: 100, y: 90, radius: 40, fill: "rgba(255, 255, 0, 0.5)" })
    yield* Draw2D.Rect.add("Faded", { x: 130, y: 10, width: 50, height: 120, fill: "white", opacity: 0.4 })
    yield* Draw2D.Rect.add("Hidden", { x: 0, y: 0, width: 200, height: 160, fill: "white", visible: false })
  }),
  "round corners, and lines inside the edge": Effect.gen(function*() {
    yield* Draw2D.Rect.add("Round", { x: 4, y: 4, width: 60, height: 40, fill: "tomato", radius: 14 })
    yield* Draw2D.Rect.add("Pill", { x: 70, y: 4, width: 60, height: 24, fill: "#0f0", radius: 400 })
    yield* Draw2D.Rect.add("Lined", { x: 136, y: 4, width: 60, height: 40, fill: "navy", stroke: { color: "white", width: 5 } })
    yield* Draw2D.Rect.add("Both", { x: 4, y: 50, width: 60, height: 40, fill: "navy", radius: 14, stroke: { color: "yellow", width: 5 } })
    // The line is wider than the corner is round, so the inside of it has none.
    yield* Draw2D.Rect.add("Thick", { x: 70, y: 50, width: 60, height: 40, fill: "navy", radius: 5, stroke: { color: "aqua", width: 12 } })
    yield* Draw2D.Rect.add("Full", { x: 136, y: 50, width: 60, height: 40, fill: "white", radius: 9, stroke: { color: "red", width: 90 } })
    yield* Draw2D.Rect.add("Only", { x: 64, y: 154, width: -60, height: -56, fill: "transparent", radius: 20, stroke: { color: "#f0f", width: 4 } })
    yield* Draw2D.Rect.add("Behind", { x: 70, y: 110, width: 126, height: 20, fill: "white" })
    // What is behind the line shows through the line, and not the fill.
    yield* Draw2D.Rect.add("Glass", { x: 76, y: 98, width: 50, height: 56, fill: "blue", radius: 10, stroke: { color: "rgba(255, 0, 0, 0.5)", width: 8 } })
    yield* Draw2D.Rect.add("Faded", { x: 140, y: 98, width: 50, height: 56, fill: "blue", radius: 10, opacity: 0.4, stroke: { color: "red", width: 8 } })
  }),
  "controls in containers": Effect.gen(function*() {
    const image = tiles(), skin = { image, region: [0, 0, 16, 16], insets: [6, 6, 6, 6] } as const
    yield* UI.column({ skin: "panel", margin: 4, padding: 10, gap: 6, label: "Craft" })
    yield* UI.Label.add("Title", { text: "Canyon", heading: 2, align: { x: "center" } })
    yield* UI.Row.add("Health", { gap: 8 }, Effect.gen(function*() {
      yield* UI.Label.add("Name", { text: "Hull", style: { font: "bold 16px serif" } })
      yield* UI.ProgressBar.add("Bar", { label: "Hull", value: 0.6, grow: 1, align: { y: "center" } })
    }))
    yield* UI.Row.add("Rest", { gap: 6, grow: 1 }, Effect.gen(function*() {
      yield* UI.TextureRect.add("Logo", { image, label: null, minWidth: 40, fit: "cover" })
      yield* UI.Column.add("Text", { skin, grow: 1 }, UI.Label.add("Said", { text: "One two three four", wrap: true, style: { color: "black" } }))
    }))
  }),
  "what lies in a box, also in a turned one in another": Effect.gen(function*() {
    const image = tiles(), box = { x: 12, y: 12, width: 60, height: 50 }, far = { x: 0, y: 0, width: 100, height: 70 }
    yield* drawnBy((draw, key) => draw.clip(key, box, all(draw, box, image)))
    yield* drawnBy((draw, key) => draw.clip(key, { x: 0, y: 0, width: 0, height: 160 }, all(draw, far, image)))
    class Turned extends Node.Service<Turned>()("Turned", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.place({ x: 110, y: 60, angle: 0.4 })
        yield* drawnBy((draw, key) => draw.clip(key, far, [
          draw.rect("all", { x: -99, y: -99, width: 400, height: 400, fill: "#333" }),
          draw.clip("inner", { x: 80, y: 90, width: -60, height: -60 }, all(draw, { x: 20, y: 30, width: 60, height: 60 }, image)),
          draw.circle("after", { x: 0, y: 0, radius: 12, fill: "white" })
        ]))
      })
    }) {}
    yield* Turned.add("Turned")
  }),
  "more boxes than there is room for at first": Effect.gen(function*() {
    yield* drawnBy((draw, key) => draw.clip(key, { x: 0, y: 0, width: 190, height: 150 }, Array.from({ length: 80 }, (_, i) => {
      const x = 20 * (i % 10), y = 20 * Math.floor(i / 10)
      return draw.clip(`${i}`, { x: x + 4, y: y + 4, width: 4 + i % 10, height: 12 }, [
        draw.circle("dot", { x: x + 10, y: y + 10, radius: 9, fill: `hsl(${i * 9}, 100%, 50%)` })
      ])
    })))
  }),
  "what lies in a box, under a camera": Effect.gen(function*() {
    const image = tiles(), box = { x: -20, y: -16, width: 40, height: 32 }
    yield* drawnBy((draw, key) => draw.clip(key, box, all(draw, box, image)))
    yield* Draw2D.Camera.add("Camera", { zoom: 3 })
  }),
  "a node that lets light through, with all below it": Effect.gen(function*() {
    const image = tiles(), box = { x: 20, y: 20, width: 60, height: 50 }
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.item({ opacity: 0.5 })
        yield* Node2D.place({ x: 100, y: 60 })
        yield* drawnBy(draw => all(draw, box, image))
        yield* Draw2D.Rect.add("Fainter", { x: 0, y: 0, width: 90, height: 16, fill: "white", opacity: 0.5 })
        const sparks = yield* Draw2D.Particles.add("Sparks", { capacity: 9, lifetime: [900, 900], speed: [0, 0], size: [20, 20], opacity: [1, 1], colors: [0xffff00] })
        yield* sparks.burst(1, { x: 20, y: 140 })
      })
    }) {}
    class Outer extends Node.Service<Outer>()("Outer", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.item({ opacity: 0.8 })
        yield* Draw2D.Rect.add("Wall", { x: 10, y: 10, width: 180, height: 20, fill: "white" })
        yield* drawnBy((draw, key) => draw.fade(key, 0.5, draw.clip("clip", box, all(draw, box, image))))
        yield* Inner.add("Inner")
      })
    }) {}
    class Gone extends Node.Service<Gone>()("Gone", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.item({ visible: false })
        yield* Draw2D.Rect.add("Wall", { x: 0, y: 0, width: 200, height: 160, fill: "white" })
      })
    }) {}
    yield* Outer.add("Outer")
    yield* Gone.add("Gone")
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
  "cells of an animation, also while one fades into another": Effect.gen(function*() {
    const image = tiles()
    const Lamp = Animation.sprites({
      sheet: Animation.sheet({ width: 8, height: 8, columns: 2, rows: 2 }), initial: "Off",
      clips: { Off: { frames: [0, 1], ticks: 2 }, On: { frames: [2], blend: 4 }, Out: { frames: [3], blend: 2 } }
    })
    const on = (state: typeof Lamp.initial) => Lamp.step(state).state
    const fading = on(on(on(Lamp.play(on(on(Lamp.initial)), "On"))))
    yield* Draw2D.Rect.add("Wall", { x: 0, y: 80, width: 200, height: 40, fill: "#406080" })
    for (const [i, state] of [Lamp.initial, on(on(Lamp.initial)), fading, on(Lamp.play(fading, "Out"))].entries()) {
      const at = { image, pose: Lamp.pose(state), x: 10 + 46 * i, width: 40, height: 40 }
      yield* Draw2D.AnimatedSprite.add(`Whole${i}`, { ...at, y: 10 })
      yield* Draw2D.AnimatedSprite.add(`Faint${i}`, { ...at, y: 80, opacity: 0.5 })
    }
    yield* Draw2D.AnimatedSprite.add("Hidden", { image, pose: Lamp.pose(fading), x: 0, y: 0, width: 200, height: 160, visible: false })
    yield* Draw2D.AnimatedSprite.add("Loading", { image: undefined, pose: Lamp.pose(fading), x: 0, y: 0, width: 200, height: 160 })
  }),
  "pictures that a shader makes": Effect.gen(function*() {
    const { White, Outline, Dissolve } = shaders(), image = slimes(), at = { image, region: [16, 0, 16, 16], width: 48, height: 48 } as const
    yield* Draw2D.Rect.add("Wall", { x: 0, y: 50, width: 200, height: 110, fill: "#406080" })
    yield* Draw2D.Sprite.add("Flash", { ...at, x: 0, y: 0, shader: White({ amount: 1 }) })
    yield* Draw2D.Sprite.add("Half", { ...at, x: 50, y: 0, shader: White({ amount: 0.5 }) })
    yield* Draw2D.Sprite.add("Outline", { ...at, x: 100, y: 0, shader: Outline({ color: [1, 1, 0] }) })
    yield* Draw2D.Sprite.add("Dissolve", { ...at, x: 150, y: 0, shader: Dissolve({ gone: 0.4, ember: [1, 0.5, 0.1] }) })
    yield* Draw2D.Sprite.add("Faint", { ...at, x: 0, y: 54, opacity: 0.5, shader: Outline({ color: [1, 1, 1] }) })
    yield* Draw2D.Image.add("Whole", { image, x: 54, y: 58, width: 96, height: 32, shader: Outline({ color: [1, 1, 1] }) })
    yield* Draw2D.Sprite.add("Plain", { ...at, x: 150, y: 54 })
    class Turned extends Node.Service<Turned>()("Turned", {
      make: Effect.fnUntraced(function*() {
        yield* Node2D.place({ x: 30, y: 130, angle: 0.4 })
        yield* Draw2D.item({ scale: { x: -1, y: 1 } })
        yield* Draw2D.Sprite.add("Sprite", { ...at, x: -20, y: -20, width: 40, height: 40, shader: Dissolve({ gone: 0.3, ember: [1, 1, 1] }) })
      })
    }) {}
    yield* Turned.add("Turned")
    const Slime = Animation.sprites({
      sheet: Animation.sheet({ width: 16, height: 16, columns: 3, rows: 1 }), initial: "Sit",
      clips: { Sit: { frames: [1] }, Jump: { frames: [2], blend: 4 } }
    })
    const pose = Slime.pose(Slime.step(Slime.step(Slime.play(Slime.initial, "Jump")).state).state)
    yield* Draw2D.AnimatedSprite.add("Fading", { image, pose, x: 70, y: 106, width: 48, height: 48, shader: Outline({ color: [1, 1, 0] }) })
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
  }),
  "scales that are not the same on both sides, over turned nodes and in each other": Effect.gen(function*() {
    const image = tiles(), box = { x: -20, y: -14, width: 40, height: 28 }
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.fnUntraced(function*({ scale }: { readonly scale: Draw2D.Item["scale"] }) {
        yield* Node2D.place({ x: 10, y: 4, angle: 0.6 })
        yield* Draw2D.item({ scale: scale!, pivot: { x: 4, y: -6 } })
        yield* drawnBy(draw => all(draw, box, image))
        yield* drawnBy((draw, key) => draw.clip(key, { x: -16, y: -10, width: 26, height: 20 }, [
          draw.rect("all", { x: -99, y: -99, width: 400, height: 400, fill: "#a03060" }),
          draw.circle("disc", { x: 10, y: 10, radius: 12, fill: "white" })
        ]))
      })
    }) {}
    class Outer extends Node.Service<Outer>()("Outer", {
      make: Effect.fnUntraced(function*({ at, scale, inner }: { readonly at: Node2D.At; readonly scale: Draw2D.Item["scale"]; readonly inner: Draw2D.Item["scale"] }) {
        yield* Node2D.place(at)
        yield* Draw2D.item({ scale: scale!, opacity: 0.9 })
        yield* Inner.add("Inner", { scale: inner })
      })
    }) {}
    yield* Outer.add("Leans", { at: { x: 45, y: 40, angle: 0.2 }, scale: { x: 1.4, y: 0.6 }, inner: 1 })
    yield* Outer.add("Mirrored", { at: { x: 150, y: 45 }, scale: { x: -1, y: 1 }, inner: { x: 1, y: 0.7 } })
    yield* Outer.add("Both", { at: { x: 55, y: 115 }, scale: { x: 0.7, y: 1.3 }, inner: { x: 1.5, y: -0.8 } })
    yield* Outer.add("Nothing", { at: { x: 100, y: 80 }, scale: { x: 0, y: 1 }, inner: 1 })
    yield* Outer.add("Flat", { at: { x: 150, y: 120 }, scale: { x: 1.2, y: 0.4 }, inner: 1 })
  }),
  "what is made large stays sharp, under a camera": Effect.gen(function*() {
    yield* Draw2D.item({ scale: { x: 6, y: 4 }, pivot: { x: 10, y: 5 } })
    yield* Draw2D.Rect.add("Card", { x: 1, y: -2, width: 14, height: 14, fill: "navy", radius: 4, stroke: { color: "yellow", width: 1.5 } })
    yield* Draw2D.Circle.add("Disc", { x: 14, y: 9, radius: 2.5, fill: "tomato" })
    yield* Draw2D.Text.add("Text", { x: 3, y: 7, value: "Rg", font: "bold 7px serif", fill: "white" })
    yield* Draw2D.Camera.add("Camera", { zoom: 1.2 })
  }),
  "what stays in the picture, and a layer, below a node that is scaled": Effect.gen(function*() {
    class Hud extends Node.Service<Hud>()("Hud", {
      make: Effect.fnUntraced(function*() {
        yield* Draw2D.layer
        yield* Draw2D.Rect.add("Bar", { x: 0, y: 0, width: 200, height: 20, fill: "blue" })
      })
    }) {}
    class Thrower extends Node.Service<Thrower>()("Thrower", {
      make: Effect.fnUntraced(function*({ at, scale }: { readonly at: Node2D.At; readonly scale: Draw2D.Item["scale"] }) {
        yield* Node2D.place(at)
        yield* Draw2D.item({ scale: scale! })
        yield* Draw2D.Rect.add("Body", { x: -10, y: -10, width: 20, height: 20, fill: "teal" })
        const sparks = yield* Draw2D.Particles.add("Sparks", {
          capacity: 20, lifetime: [900, 900], speed: [6, 9], drag: 0.1, size: [14, 14], colors: [0xffc040], spread: 0.6, seed: 4
        })
        yield* sparks.burst(9, { x: 12, y: 4, angle: 0.3 })
      })
    }) {}
    yield* Thrower.add("Mirrored", { at: { x: 100, y: 60, angle: 0.3 }, scale: { x: -2, y: 1 } })
    yield* Thrower.add("Nothing", { at: { x: 110, y: 120 }, scale: 0 })
    yield* Hud.add("Hud")
  }),
  "controls that are made larger and smaller": Effect.gen(function*() {
    yield* UI.column({ margin: 6, gap: 6 })
    yield* UI.Button.add("Large", { label: "Craft", scale: { x: 1.2, y: 1.1 }, align: { x: "center" } })
    yield* UI.ProgressBar.add("Bar", { label: "Hull", value: 0.6, scale: { x: 0.8, y: 1.5 } })
    yield* UI.Scroll.add("List", { label: "Rows", grow: 1, scale: 0.8 }, UI.Column.add("Rows", { gap: 4 }, Effect.forEach([1, 2, 3, 4, 5, 6], n =>
      UI.Label.add(`Row${n}`, { text: `Row ${n} of six` }))))
  })
}

export type Scene = keyof typeof scenes
export const names = Object.keys(scenes) as Scene[]

/** Draw a scene with a renderer and on a canvas, and give how much is another colour. */
export const compared = Effect.fnUntraced(function*(name: Scene, renderer: Layer.Layer<any>) {
  class Drawn extends Node.Service<Drawn>()("Drawn", { make: () => scenes[name] as Effect.Effect<void, never, never> }) {}
  return apart(yield* shown(Drawn, Canvas.layer), yield* shown(Drawn, renderer))
})
