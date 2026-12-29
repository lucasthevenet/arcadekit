/** A browser that has no WebGL 2, or not always. The context is one for the whole page, so this is a file of its own. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { pixels, shaders, size, tiles } from "../draw2d-scenes.ts"
import { present, services, stage } from "../surfaces.ts"
import { guard } from "./guard.ts"

guard()

it.live("draws a sprite as it is, says so once, and uses the shader when the browser can", () => Effect.gen(function*() {
  const { White } = shaders(), warned = vi.mocked(console.warn)
  const { getContext } = OffscreenCanvas.prototype
  let gives = false
  vi.spyOn(OffscreenCanvas.prototype, "getContext").mockImplementation(function(this: OffscreenCanvas, ...given: any) {
    return given[0] === "webgl2" && !gives ? null : Reflect.apply(getContext, this, given)
  })
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.fnUntraced(function*() {
      yield* Draw2D.Image.add("Image", { image: tiles(), x: 0, y: 0, width: 80, height: 80, shader: White({ amount: 1 }) })
      yield* Draw2D.Sprite.add("Sprite", { image: tiles(), region: [8, 0, 8, 8], x: 80, y: 0, width: 80, height: 80, shader: White({ amount: 1 }) })
    })
  }) {}
  const element = yield* stage, handle = yield* Browser.attach(Browser.surface(Page, { size }), element)
  const seen = () => {
    present(handle)
    const { at } = pixels(element)
    return [at(20, 20), at(120, 40)]
  }
  expect([seen(), seen()]).toEqual([[[255, 0, 0], [0, 255, 0]], [[255, 0, 0], [0, 255, 0]]])
  expect(warned.mock.calls.map(String)).toEqual([expect.stringContaining("no WebGL 2")])
  gives = true
  expect(seen()).toEqual([[255, 255, 255], [255, 255, 255]])
}).pipe(Effect.scoped, Effect.provide(services), Effect.provide(Canvas.layer)))
