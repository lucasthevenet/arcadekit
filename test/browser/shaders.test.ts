/** What every renderer has to do for a sprite with a shader, beside the scenes in `draw2d-scenes.ts`. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { Node } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, Canvas, Draw2D, Pictures } from "arcadekit/browser"
import { Gpu } from "@arcadekit/gpu"
import { Pixi } from "@arcadekit/pixi"
import { Vgpu } from "@arcadekit/vgpu"
import { pixels, shaders, shown, size, tiles } from "../../packages/arcadekit/test/draw2d-scenes.ts"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"
import { guard } from "../../packages/arcadekit/test/browser/guard.ts"
import { watched } from "../../packages/arcadekit/test/browser/shading.ts"

guard()

const { White } = shaders()
const Same = Draw2D.shader({ name: "Same", fragment: "vec4 shade(vec2 at) { return picture(at); }" })
const Red = Draw2D.shader({ name: "Red", uniforms: { much: "float" }, fragment: "vec4 shade(vec2 at) { return vec4(much, 0, 0, 1); }" })
const renderers = [["canvas", Canvas.layer], ["pixi", Pixi.layer], ["vgpu", Vgpu.layer], ["gpu", Gpu.layer]] as const

const page = (make: Effect.Effect<any, never, any>) => class Page extends Node.Service<Page>()("Page", { make: () => make }) {}
const inBrowser = <A>(effect: Effect.Effect<A, any, any>, renderer: Layer.Layer<any>) =>
  effect.pipe(Effect.scoped, Effect.provide(Layer.merge(services, renderer))) as Effect.Effect<A>
const near = (color: readonly number[]) => color.map(n => expect.closeTo(n, -0.6))

/** A PNG of one color with every alpha from 0 to 255, which a file does not multiply. */
function png() {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!, data = ctx.createImageData(16, 16)
  canvas.width = canvas.height = 16
  for (let i = 0; i < 256; i++) data.data.set([200, 80, 40, i], 4 * i)
  ctx.putImageData(data, 0, 0)
  return canvas.toDataURL("image/png")
}

it.live.each(renderers)("keeps every alpha of a texture that was loaded, with %s", ([, renderer]) => inBrowser(Effect.gen(function*() {
  const texture = Asset.texture(png()), scene = (shader?: Draw2D.Shaded) => shown(page(Effect.gen(function*() {
    const image = yield* Node.load(texture)
    // Nothing is seen until the picture is there, and then both are.
    yield* Draw2D.Rect.add("Ground", { x: 0, y: 0, width: 200, height: 160, fill: "#208040", visible: Effect.map(image, one => one !== undefined) })
    yield* Draw2D.Image.add("I", { image, x: 0, y: 0, width: 160, height: 160, shader })
  })), renderer)
  const plain = yield* scene(), same = yield* scene(Same()), flash = yield* scene(White({ amount: 1 }))
  let most = 0
  for (const [i, n] of plain.data.entries()) most = Math.max(most, Math.abs(n - same.data[i]!))
  expect(most).toBeLessThanOrEqual(2)
  // In the middle of the pixel with the alpha 8 * 16 + 8.
  const over = (color: number, ground: number) => ground + (color - ground) * 136 / 255
  expect(plain.at(85, 85)).toEqual(near([over(200, 0x20), over(80, 0x80), over(40, 0x40)]))
  expect(flash.at(85, 85)).toEqual(near([over(255, 0x20), over(255, 0x80), over(255, 0x40)]))
}), renderer))

/** Every canvas that a renderer puts on the card, from now on. */
function uploads() {
  const seen: unknown[] = []
  const { copyExternalImageToTexture } = GPUQueue.prototype
  vi.spyOn(GPUQueue.prototype, "copyExternalImageToTexture").mockImplementation(function(this: GPUQueue, from, ...given) {
    seen.push(from.source)
    return copyExternalImageToTexture.call(this, from, ...given)
  })
  for (const GL of [WebGLRenderingContext, WebGL2RenderingContext]) {
    for (const name of ["texImage2D", "texSubImage2D"] as const) {
      const before = GL.prototype[name] as (...given: any[]) => void
      vi.spyOn(GL.prototype, name).mockImplementation(function(this: WebGLRenderingContext, ...given: any[]) {
        if (!(this.canvas instanceof OffscreenCanvas)) seen.push(given.at(-1))
        return before.apply(this, given)
      })
    }
  }
  return (canvas: HTMLCanvasElement) => seen.filter(one => one === canvas).length
}

it.live.each(renderers)("shows each change of a number, and puts a picture that stays on the card once, with %s", ([name, renderer]) =>
  inBrowser(Effect.gen(function*() {
    const seen = watched(), uploaded = uploads(), image = yield* Effect.promise(() => createImageBitmap(tiles()))
    let much = 0.2
    const element = yield* stage, handle = (yield* Browser.attach(Browser.surface(page(Draw2D.Image.add("I", {
      image, x: 0, y: 0, width: 160, height: 160, shader: Effect.sync(() => Red({ much }))
    })), { size }) as any, element) as any) as Browser.Handle<unknown, never>
    const at = () => pixels(element).at(40, 40)
    yield* presentUntil(handle, () => at()[0]! > 0)
    expect(at()).toEqual(near([51, 0, 0]))
    for (much of [0.6, 1, 0.4]) {
      present(handle)
      expect(at()).toEqual(near([255 * much, 0, 0]))
    }
    const canvas = seen.shown.at(-1)!, { made } = seen, before = uploaded(canvas)
    expect(Pictures.changes(canvas)).toBe(true)
    for (let i = 0; i < 3; i++) present(handle)
    expect([seen.made, uploaded(canvas), Pictures.changes(canvas)]).toEqual([made, before, false])
    expect(at()).toEqual(near([102, 0, 0]))
    // A canvas needs no upload, so there is nothing to spare.
    expect(before > 0).toBe(name !== "canvas")
    much = 0.8
    present(handle)
    expect(at()).toEqual(near([204, 0, 0]))
    expect(uploaded(canvas)).toBe(name === "canvas" ? 0 : before + 1)
  }), renderer))

it.live.each(renderers)("shows a number that changed while the sprite was too small to be drawn, with %s", ([, renderer]) =>
  inBrowser(Effect.gen(function*() {
    const image = yield* Effect.promise(() => createImageBitmap(tiles()))
    let much = 0.2, scale = 1
    const element = yield* stage, handle = (yield* Browser.attach(Browser.surface(page(Effect.gen(function*() {
      yield* Draw2D.Rect.add("Ground", { x: 160, y: 0, width: 40, height: 40, fill: "white" })
      // Its node is asked at any scale, so its picture is made also when no renderer hears of it.
      yield* Node.box("Body", Draw2D.item({ scale: Effect.sync(() => scale) }),
        Draw2D.Image.add("I", { image, x: 0, y: 0, width: 160, height: 160, shader: Effect.sync(() => Red({ much })) }))
    })), { size }) as any, element) as any) as Browser.Handle<unknown, never>
    const at = () => pixels(element).at(40, 40)
    yield* presentUntil(handle, () => at()[0]! > 0)
    expect(at()).toEqual(near([51, 0, 0]))
    ;[much, scale] = [0.6, 0]
    present(handle)
    expect(at()).toEqual([0, 0, 0])
    scale = 1
    present(handle)
    expect(at()).toEqual(near([153, 0, 0]))
  }), renderer))

it.live.each(renderers)("has the shader again after the hidden context was lost, with %s", ([, renderer]) => inBrowser(Effect.gen(function*() {
  const seen = watched(), image = yield* Effect.promise(() => createImageBitmap(tiles()))
  const element = yield* stage, handle = (yield* Browser.attach(Browser.surface(page(Draw2D.Image.add("I", {
    image, x: 0, y: 0, width: 160, height: 160, shader: White({ amount: 1 })
  })), { size }) as any, element) as any) as Browser.Handle<unknown, never>
  const at = () => pixels(element).at(40, 40), white = [255, 255, 255]
  yield* presentUntil(handle, () => at()[0]! > 0)
  expect(at()).toEqual(white)
  for (let i = 0; i < 2; i++) {
    const lost = seen.by!
    lost.getExtension("WEBGL_lose_context")!.loseContext()
    present(handle)
    expect(seen.by).not.toBe(lost)
    expect(at()).toEqual(white)
  }
}), renderer))
