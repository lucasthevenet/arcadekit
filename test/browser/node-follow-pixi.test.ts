/** Nodes that draw themselves look the same with PixiJS as on a canvas, and keep their Pixi objects. */
import { expect, it } from "@effect/vitest"
import { Cause, Effect, Exit, Layer } from "effect"
import * as P from "pixi.js"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { present, presentUntil, services, stage } from "../surfaces.ts"

const size = [200, 160] as const

/** Four colours, so a part of it tells which part it is. */
function tiles() {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = canvas.height = 16
  ;["#ff0000", "#00ff00", "#0000ff", "#ffff00"].forEach((color, i) => {
    ctx.fillStyle = color
    ctx.fillRect(8 * (i % 2), 8 * (i >> 1), 8, 8)
  })
  return canvas
}

/** The pixels of the only canvas in an element, over black. */
function pixels(element: Element) {
  const from = element.querySelector("canvas")!, to = document.createElement("canvas")
  to.width = from.width
  to.height = from.height
  const ctx = to.getContext("2d")!
  ctx.fillRect(0, 0, to.width, to.height)
  ctx.drawImage(from, 0, 0)
  const { data } = ctx.getImageData(0, 0, to.width, to.height)
  return { data, at: (x: number, y: number) => [...data.slice((y * to.width + x) * 4, (y * to.width + x) * 4 + 3)] }
}
type Pixels = ReturnType<typeof pixels>

/** The part of the pixels that are clearly another colour, and the part that is not black at all. */
function apart(a: Pixels, b: Pixels) {
  let other = 0, drawn = 0
  for (let i = 0; i < a.data.length; i += 4) {
    const far = Math.max(...[0, 1, 2].map(c => Math.abs(a.data[i + c]! - b.data[i + c]!)))
    if (far > 96) other++
    if (a.data[i]! + a.data[i + 1]! + a.data[i + 2]! > 48) drawn++
  }
  return { other: other / (a.data.length / 4), drawn: drawn / (a.data.length / 4) }
}

const bare = Pixi.configure({ antialias: true, preserveDrawingBuffer: true }).layer

/** Draw a node that has no game with one renderer, and give what is on the screen. */
const shown = (type: any, renderer: Layer.Layer<any>) => Effect.scoped(Effect.gen(function*() {
  const element = yield* stage
  const handle = yield* Browser.attach(Draw2D.surface(type, { size }) as any, element) as any
  const drawn = () => { const { data } = pixels(element); return data.some((n, i) => i % 4 < 3 && n > 0) }
  yield* presentUntil(handle, drawn)
  return pixels(element)
})).pipe(Effect.provide(Layer.merge(services, renderer))) as Effect.Effect<Pixels>

const scenes = {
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
  })
}

it.live.each(Object.keys(scenes) as (keyof typeof scenes)[])("draws %s as a canvas does", name => Effect.gen(function*() {
  class Scene extends Node.Service<Scene>()("Scene", { make: () => scenes[name] as Effect.Effect<void, never, never> }) {}
  const canvas = yield* shown(Scene, Canvas.layer), pixi = yield* shown(Scene, bare)
  const { other, drawn } = apart(canvas, pixi)
  expect(drawn).toBeGreaterThan(0.05)
  // Only edges may differ, because each has its own way to smooth them.
  expect(other).toBeLessThan(0.001)
}))

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*() {
    const at = yield* Node2D.place({ x: 0, y: 0 }), age = yield* Node.state(0)
    yield* Node.process(Effect.andThen(at.update(p => ({ ...p, x: p.x + 1 })), age.update(n => n + 1)))
    yield* Node.after("200 millis", Node.free)
    return { age: age.get }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const buoys = yield* Node.group("Buoys", Buoy)
    yield* buoys.spawn()
  })
}) {}
const Water = Node.simulation(Bay)

it.live("keeps the Pixi objects of a node for as long as it follows the game", () => Effect.gen(function*() {
  const sheet = tiles(), sparks = 500
  let zoom = 1, gone = 0, seen: P.Container | undefined
  class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
    make: Effect.fnUntraced(function*(buoy: Node.Observed<typeof Buoy>) {
      yield* Pixi.paint(h => h.batch("sparks", P.Texture.WHITE, sparks, (p, i) => { p.x = i % 50; p.y = 20 }))
      yield* Pixi.paint(h => Effect.map(buoy.age, age => [age > 3 ? h.circle("old", { radius: 2, fill: "red" }) : null]))
      yield* Draw2D.Circle.add("Float", { x: 0, y: 0, radius: Effect.map(buoy.age, age => 4 + age), fill: "lime" })
      yield* Draw2D.Text.add("Name", { x: 0, y: 0, value: "B", font: "4px serif", fill: "white" })
      yield* Draw2D.Image.add("Picture", { x: -40, y: -8, width: 16, height: 16, image: sheet })
      yield* Node.fork(Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => void gone++)), Effect.never))
    })
  }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      const match = yield* Session.add("Match", Session.local(Water))
      yield* Node.follow(Buoy, BuoyView, { in: match })
      yield* Draw2D.Camera.add("Camera", { zoom: Effect.sync(() => zoom) })
    })
  }) {}
  const renderer = Pixi.configure({ preserveDrawingBuffer: true, beforeRender: stage => { seen = stage } }).layer
  yield* Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* Browser.attach(Draw2D.surface(Page, { size }), element)
    const every = (type: abstract new(...args: never) => P.Container) => {
      const found: P.Container[] = [], walk = (at: P.Container) => { if (at instanceof type) found.push(at); at.children.forEach(walk) }
      if (seen) walk(seen)
      return found
    }
    yield* handle.tick
    yield* presentUntil(handle, () => every(P.Sprite).length > 0)
    const before = [P.Graphics, P.Text, P.Sprite, P.ParticleContainer].map(type => every(type)[0])
    const [float, name, , crowd] = before as [P.Graphics, P.Text, P.Sprite, P.ParticleContainer]
    expect(crowd.particleChildren.length).toBe(sparks)
    const plain = name.resolution, small = float.context.bounds.width

    // A canvas that is painted again shows that, as it would on another canvas. This one was red at the left.
    const left = float.getGlobalPosition().x - 36
    const ctx = sheet.getContext("2d")!
    expect(pixels(element).at(left, 76)).toEqual([255, 0, 0])
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, 16, 16)
    present(handle)
    expect(pixels(element).at(left, 76)).toEqual([255, 255, 255])

    // What is seen larger is made again with more detail, and only when that doubles.
    zoom = 5
    present(handle)
    expect(name.resolution).toBe(8 * plain)
    const made = float.context.instructions[0]
    zoom = 7
    present(handle)
    expect(float.context.instructions[0]).toBe(made)
    // However large it is seen, there is an end to the pixels and corners it is made of.
    zoom = 100_000
    present(handle)
    expect(name.resolution).toBeGreaterThan(100)
    expect(name.resolution * (Math.max(name.width, name.height) + 2 * name.style.padding)).toBeLessThanOrEqual(2049)
    expect((float.context.instructions[0]!.data as { path: P.GraphicsPath }).path.instructions[0]!.data[2]).toBeCloseTo(2048)
    zoom = 1
    present(handle)
    expect(name.resolution).toBe(plain)

    for (let i = 0; i < 5; i++) yield* handle.tick
    present(handle)
    expect(float.context.bounds.width).toBeCloseTo(small + 10)
    expect(every(P.Graphics)).toHaveLength(2)
    expect([every(P.Graphics)[1], every(P.Text)[0], every(P.Sprite)[0], every(P.ParticleContainer)[0]]).toEqual(before)
    expect(before.some(one => one!.destroyed)).toBe(false)

    for (let i = 0; i < 20; i++) yield* handle.tick
    present(handle)
    expect(gone).toBe(1)
    expect(before.every(one => one!.destroyed)).toBe(true)
    expect(every(P.Graphics)).toEqual([])
  }).pipe(Effect.provide(Layer.merge(services, renderer)))
}).pipe(Effect.scoped))

it.live("ends the page with the reason when PixiJS cannot read a colour", () => Effect.gen(function*() {
  class Wrong extends Node.Service<Wrong>()("Wrong", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "no colour" })
    })
  }) {}
  const element = yield* stage
  const exit = yield* Effect.exit(Browser.run(Draw2D.surface(Wrong, { size }), element))
  const failed = Exit.isFailure(exit) && Cause.squash(exit.cause)
  expect(failed).toMatchObject({ _tag: "PaintFailed" })
  expect(String((failed as Error).cause)).toContain("no colour")
}).pipe(Effect.provide(Layer.merge(services, Pixi.layer)), Effect.scoped))
