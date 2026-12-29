/** Nodes that draw themselves look the same with WebGPU as on a canvas, and keep what they have on the device. */
import { expect, it, vi } from "@effect/vitest"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Cause, Effect, Exit, Layer } from "effect"
import type { Gpu } from "vgpu"
import { Node, Node2D, Session } from "arcadekit"
import { Browser, Draw2D } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { compared, names, pixels, size, tiles } from "../../../arcadekit/test/draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

it.live.each(names)("draws %s as a canvas does", name => Effect.gen(function*() {
  const { other, drawn } = yield* compared(name, Vgpu.configure({ antialias: true }).layer)
  expect(drawn).toBeGreaterThan(0.05)
  expect(other).toBeLessThan(0.0005)
}))

const red = [255, 0, 0], lime = [0, 255, 0], blue = [0, 0, 255], white = [255, 255, 255], black = [0, 0, 0]

/** A renderer that tells which device it draws with, and what was made and uploaded there. */
function watched(settings: Vgpu.Settings = {}) {
  const seen = { gpus: [] as Gpu[], errors: [] as string[], made: 0, freed: 0, uploads: 0, widest: 0 }
  const { layer } = Vgpu.configure({
    ...settings,
    beforeRender(gpu) {
      if (seen.gpus.includes(gpu)) return
      seen.gpus.push(gpu)
      const device = gpu.gpu, { createTexture } = device
      device.addEventListener("uncapturederror", ({ error }) => { seen.errors.push(error.message) })
      vi.spyOn(device, "createTexture").mockImplementation(options => {
        const texture = createTexture.call(device, options), { destroy } = texture
        seen.made++
        seen.widest = Math.max(seen.widest, texture.width, texture.height)
        texture.destroy = () => { seen.freed++; destroy.call(texture) }
        return texture
      })
      const { queue } = device, { copyExternalImageToTexture } = queue
      vi.spyOn(queue, "copyExternalImageToTexture").mockImplementation((...args) => {
        seen.uploads++
        copyExternalImageToTexture.apply(queue, args)
      })
    }
  })
  return { seen, provided: Layer.merge(services, layer) }
}

class Buoy extends Node.Service<Buoy>()("Buoy", {
  make: Effect.fnUntraced(function*() {
    const at = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(at.update(p => ({ ...p, x: p.x + 1 })))
    yield* Node.after("200 millis", Node.free)
    return { x: Effect.map(at.get, ({ x }) => x) }
  })
}) {}
class Bay extends Node.Service<Bay>()("Bay", {
  make: Effect.fnUntraced(function*() {
    const buoys = yield* Node.group("Buoys", Buoy)
    yield* buoys.spawn()
  })
}) {}
const Water = Node.simulation(Bay)

it.live("keeps the pictures of a node on the device for as long as it follows the game", () => {
  const { seen, provided } = watched()
  return Effect.gen(function*() {
    const sheet = tiles()
    let zoom = 1
    class BuoyView extends Node.Service<BuoyView>()("BuoyView", {
      make: Effect.fnUntraced(function*(_: Node.Observed<typeof Buoy>) {
        yield* Draw2D.Text.add("Name", { x: 0, y: 30, value: "Ada", font: "12px serif", fill: "white" })
        yield* Draw2D.Text.add("Nothing", { x: 0, y: 30, value: "  ", font: "12px serif", fill: "white" })
        yield* Draw2D.Image.add("Picture", { x: -40, y: -8, width: 16, height: 16, image: sheet })
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Match", Water)
        yield* Node.follow(Buoy, BuoyView, { in: match })
        yield* Draw2D.Camera.add("Camera", { zoom: Effect.sync(() => zoom) })
      })
    }) {}
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Page, { size }), element)
    yield* handle.tick
    yield* presentUntil(handle, () => seen.uploads > 0)
    const count = (act: () => void) => {
      const { made, freed, uploads } = seen
      act()
      return { made: seen.made - made, freed: seen.freed - freed, uploads: seen.uploads - uploads }
    }
    const draw = () => present(handle)
    draw()
    // Only the picture that can change is uploaded for a frame, and nothing is made for it.
    expect(count(draw)).toEqual({ made: 0, freed: 0, uploads: 1 })
    expect(pixels(element).at(63, 75)).toEqual(red)
    const ctx = sheet.getContext("2d")!
    ctx.fillStyle = "white"
    ctx.fillRect(0, 0, 16, 16)
    draw()
    expect(pixels(element).at(63, 75)).toEqual(white)
    // It can also get another size.
    sheet.width = 4
    ctx.fillStyle = "blue"
    ctx.fillRect(0, 0, 4, 16)
    expect(count(draw)).toEqual({ made: 1, freed: 1, uploads: 1 })
    expect(pixels(element).at(63, 75)).toEqual(blue)

    // A text that is seen larger is made again with more detail, and only when that doubles.
    zoom = 3
    expect(count(draw)).toEqual({ made: 1, freed: 1, uploads: 2 })
    zoom = 4
    expect(count(draw)).toEqual({ made: 0, freed: 0, uploads: 1 })
    // However large it is seen, there is an end to the pixels it is made of.
    seen.widest = 0
    zoom = 100_000
    draw()
    expect(seen.widest).toBeGreaterThan(1000)
    expect(seen.widest).toBeLessThanOrEqual(2052)
    zoom = 1
    draw()
    yield* handle.tick
    expect(count(draw)).toEqual({ made: 0, freed: 0, uploads: 1 })

    for (let i = 0; i < 20; i++) yield* handle.tick
    expect(count(draw)).toEqual({ made: 0, freed: 2, uploads: 0 })
    expect(pixels(element).data.every((n, i) => i % 4 === 3 || n === 0)).toBe(true)
    yield* Effect.promise(() => seen.gpus[0]!.settled())
    expect(seen.errors).toEqual([])
  }).pipe(Effect.provide(provided), Effect.scoped)
})

const ring = prepareShader(`
  @group(0) @binding(0) var<uniform> at: vec4f;
  @fragment fn fs_main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
    let near = length(pixel.xy - at.xy) < 10.0 * at.w;
    return vec4f(0, 0, 1, 1) * f32(near);
  }
`)

it.live("paints by hand where each node is, with keys of its own", () => {
  const { seen, provided } = watched({ pixelRatio: 1 })
  return Effect.gen(function*() {
    const frames: string[] = []
    class Boat extends Node.Service<Boat>()("Boat", {
      make: Effect.fnUntraced(function*({ name, x }: { readonly name: string; readonly x: number }) {
        yield* Node2D.place({ x, y: 0, angle: Math.PI / 2 })
        yield* Vgpu.paint(h => [
          h.frame("pass", () => { frames.push(name) }),
          h.effect("ring", ring, (_, at) => ({ at: [at.x, at.y, at.angle, at.scale] }), "premultiplied"),
          h.batch("dots", null, 2, (out, i) => { out.x = 12 + 8 * i; out.y = -2; out.width = 4; out.height = 4; out.tint = 0x00ff00 }),
          h.circle("hull", { x: 0, y: 0, radius: 4, fill: "red" })
        ])
      })
    }) {}
    class Harbour extends Node.Service<Harbour>()("Harbour", {
      make: Effect.fnUntraced(function*() {
        yield* Boat.add("One", { name: "one", x: -25 })
        yield* Boat.add("Two", { name: "two", x: 25 })
        yield* Draw2D.Camera.add("Camera", { zoom: 2 })
      })
    }) {}
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Harbour, { size }), element)
    yield* presentUntil(handle, () => frames.length > 0)
    expect(frames).toEqual(["one", "two"])
    const { at } = pixels(element)
    for (const x of [50, 150]) {
      // The boat is turned, so what is to its right is below it on the screen.
      expect([at(x, 80), at(x, 80 + 14), at(x, 80 + 28), at(x, 80 + 44), at(x, 80 + 60)]).toEqual([red, blue, lime, lime, black])
      expect(at(x + 28, 80)).toEqual(black)
    }
    yield* Effect.promise(() => seen.gpus[0]!.settled())
    expect(seen.errors).toEqual([])
  }).pipe(Effect.provide(provided), Effect.scoped)
})

it.live("writes a text again when its font comes in, and draws it on the next device after a loss", () => {
  const { seen, provided } = watched()
  return Effect.gen(function*() {
    class Sign extends Node.Service<Sign>()("Sign", {
      make: () => Draw2D.Text.add("Name", { x: 5, y: 100, value: "Wim", font: "60px Later, monospace", fill: "white" })
    }) {}
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Sign, { size }), element)
    const lit = () => {
      const { data } = pixels(element)
      let count = 0
      for (let i = 0; i < data.length; i += 4) if (data[i]! > 128) count++
      return count
    }
    yield* presentUntil(handle, () => lit() > 0)
    const before = lit(), face = new FontFace("Later", "local('Liberation Serif Bold'), local('DejaVu Serif Bold'), local('Times New Roman Bold')")
    yield* Effect.acquireRelease(Effect.sync(() => document.fonts.add(face)), () => Effect.sync(() => { document.fonts.delete(face) }))
    yield* Effect.promise(() => face.load())
    yield* presentUntil(handle, () => Math.abs(lit() - before) > 100)
    const after = lit()

    const [first] = seen.gpus
    first!.gpu.destroy()
    yield* Effect.promise(() => first!.lost)
    yield* presentUntil(handle, () => seen.gpus.length === 2)
    present(handle)
    expect(lit()).toBe(after)
  }).pipe(Effect.provide(provided), Effect.scoped)
})

it.live("skips a frame that comes right as the device is lost, and draws the next ones on a new device", () => {
  const { seen, provided } = watched()
  return Effect.gen(function*() {
    const sheet = tiles()
    class Picture extends Node.Service<Picture>()("Picture", {
      make: () => Draw2D.Sprite.add("Tile", { x: 0, y: 0, width: 32, height: 32, image: sheet, region: [0, 0, 16, 16] })
    }) {}
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Picture, { size }), element)
    const shown = () => pixels(element).at(8, 8)
    yield* presentUntil(handle, () => shown().some(n => n > 0))
    const before = shown(), device = seen.gpus[0]!.gpu
    device.destroy()
    // Not `lost` of vgpu, which is done later. The surface is not taken down yet, and any wait would hide that.
    yield* Effect.promise(() => device.lost)
    present(handle)
    expect(seen.gpus.length).toBe(1)
    yield* presentUntil(handle, () => seen.gpus.length === 2)
    expect(shown()).toEqual(before)
    yield* Effect.promise(() => seen.gpus[1]!.settled())
    expect(seen.errors).toEqual([])
  }).pipe(Effect.provide(provided), Effect.scoped)
})

it.live("smooths the edge of a circle only when it is asked to", () => Effect.gen(function*() {
  class Disc extends Node.Service<Disc>()("Disc", {
    make: () => Draw2D.Circle.add("Dot", { x: 100, y: 80, radius: 40, fill: "white" })
  }) {}
  const between = (antialias: boolean) => Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* Browser.attach(Browser.surface(Disc, { size }), element)
    yield* presentUntil(handle, () => pixels(element).at(100, 80)[0] === 255)
    return pixels(element).data.filter((n, i) => i % 4 === 0 && n > 0 && n < 255).length
  }).pipe(Effect.provide(Layer.merge(services, Vgpu.configure({ antialias }).layer)), Effect.scoped)
  expect(yield* between(false)).toBe(0)
  // It is about 250 pixels round, and hardly any of them is covered whole.
  expect(yield* between(true)).toBeGreaterThan(200)
}))

const drawn = (fill: string, settings: Vgpu.Settings = {}) => Effect.gen(function*() {
  class Dot extends Node.Service<Dot>()("Dot", {
    make: () => Draw2D.Rect.add("Dot", { x: 0, y: 0, width: 200, height: 160, fill })
  }) {}
  const element = yield* stage
  const handle = yield* Browser.attach(Browser.surface(Dot, { size }), element)
  yield* presentUntil(handle, () => pixels(element).at(9, 9).some(n => n > 0))
  return pixels(element, settings.colorSpace).at(9, 9)
}).pipe(Effect.provide(Layer.merge(services, Vgpu.configure(settings).layer)), Effect.scoped)

it.live("draws any CSS colour, also in a wider colour space", () => Effect.gen(function*() {
  // The last one is only in the wider one.
  for (const fill of ["oklch(0.7 0.1 200)", "hsl(20 80% 40%)", "color(display-p3 0 1 0)"]) {
    for (const colorSpace of ["srgb", "display-p3"] as const) {
      const ctx = document.createElement("canvas").getContext("2d", { colorSpace })!
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, 1, 1)
      const canvas = ctx.getImageData(0, 0, 1, 1).data, made = yield* drawn(fill, { colorSpace })
      made.forEach((n, i) => expect(Math.abs(n - canvas[i]!), `${fill} in ${colorSpace}`).toBeLessThanOrEqual(2))
    }
  }
}))

it.live("ends the page with the reason when a colour cannot be read", () => Effect.gen(function*() {
  class Wrong extends Node.Service<Wrong>()("Wrong", {
    make: () => Draw2D.Circle.add("Dot", { x: 0, y: 0, radius: 4, fill: "no colour" })
  }) {}
  const element = yield* stage
  const exit = yield* Effect.exit(Browser.run(Browser.surface(Wrong, { size }), element))
  const failed = Exit.isFailure(exit) && Cause.squash(exit.cause)
  expect(failed).toMatchObject({ _tag: "PaintFailed" })
  expect(String((failed as Error).cause)).toContain('Unable to read the color "no colour"')
}).pipe(Effect.provide(Layer.merge(services, Vgpu.layer)), Effect.scoped))
