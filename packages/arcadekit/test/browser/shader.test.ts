/** A shader of a game's own on a sprite, drawn on a canvas. `test/browser/shaders.test.ts` has what every renderer does. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { cdp } from "vitest/browser"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { pixels, shaders, shown, size, slimes, tiles } from "../draw2d-scenes.ts"
import { present, services, stage } from "../surfaces.ts"
import { guard } from "./guard.ts"
import { watched } from "./shading.ts"

guard()

const red = [255, 0, 0], lime = [0, 255, 0], blue = [0, 0, 255], yellow = [255, 255, 0], white = [255, 255, 255], black = [0, 0, 0]
const { White, Outline } = shaders()
const Same = Draw2D.shader({ name: "Same", fragment: "vec4 shade(vec2 at) { return picture(at); }" })
const Red = Draw2D.shader({ name: "Red", uniforms: { much: "float" }, fragment: "vec4 shade(vec2 at) { return vec4(much, 0, 0, 1); }" })

const page = (make: Effect.Effect<any, never, any>) => class Page extends Node.Service<Page>()("Page", { make: () => make }) {}
const inBrowser = <A>(effect: Effect.Effect<A, any, any>) =>
  effect.pipe(Effect.scoped, Effect.provide(services), Effect.provide(Canvas.layer)) as Effect.Effect<A>
/** A page that a test draws frame by frame. */
const opened = (make: Effect.Effect<any, never, any>) => Effect.gen(function*() {
  const element = yield* stage
  const handle = (yield* Browser.attach(Browser.surface(page(make), { size }) as any, element) as any) as Browser.Handle<unknown, never>
  return { draw: () => present(handle), look: () => pixels(element), at: (x: number, y: number) => pixels(element).at(x, y) }
})
const plain = (color: string, width = 16, height = 16) => {
  const canvas = document.createElement("canvas"), ctx = canvas.getContext("2d")!
  canvas.width = width
  canvas.height = height
  const fill = (color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, width, height)
  }
  fill(color)
  return { canvas, fill }
}
const bitmap = (canvas: HTMLCanvasElement) => Effect.promise(() => createImageBitmap(canvas))

it.live("flashes in exact colors, and a half clear pixel is half clear white", () => Effect.gen(function*() {
  // A pixel of the slime is 10 wide here. It is opaque above, half clear below, and clear around both.
  const { at } = yield* shown(page(Effect.gen(function*() {
    yield* Draw2D.Rect.add("Ground", { x: 100, y: 0, width: 100, height: 160, fill: "blue" })
    yield* Draw2D.Sprite.add("Slime", { image: slimes(), region: [16, 0, 16, 16], x: 20, y: 0, width: 160, height: 160, shader: White({ amount: 1 }) })
  })), Canvas.layer)
  expect([at(85, 45), at(125, 45), at(25, 45), at(175, 45)]).toEqual([white, white, black, blue])
  const half = (n: number) => expect.closeTo(n, -0.5)
  expect([at(85, 115), at(125, 115)]).toEqual([[128, 128, 128].map(half), [128, 128, 255].map(half)])
}))

it.live("mixes a part of a flash with the color of the picture", () => Effect.gen(function*() {
  const { at } = yield* shown(page(Draw2D.Image.add("I", { image: tiles(), x: 0, y: 0, width: 160, height: 160, shader: White({ amount: 0.2 }) })), Canvas.layer)
  expect([at(40, 40), at(120, 40), at(40, 120), at(120, 120)]).toEqual([[255, 51, 51], [51, 255, 51], [51, 51, 255], [255, 255, 51]])
}))

it.live("draws an outline beyond the box, which stays where it was, and sees no neighbour in the sheet", () => Effect.gen(function*() {
  const { at } = yield* shown(page(Effect.gen(function*() {
    // Its two neighbours fill their cells, so their colors and an outline of them would lie at its sides.
    yield* Draw2D.Sprite.add("Slime", { image: slimes(), region: [16, 0, 16, 16], x: 10, y: 0, width: 80, height: 80, shader: Outline({ color: [1, 1, 0] }) })
    yield* Draw2D.Sprite.add("Cell", { image: slimes(), region: [0, 0, 16, 16], x: 110, y: 40, width: 80, height: 80, shader: Outline({ color: [1, 1, 0] }) })
  })), Canvas.layer)
  // The slime begins two pixels of 5 into its cell, and the line is the pixel before that.
  expect([at(12, 22), at(17, 22), at(22, 22)]).toEqual([black, yellow, [32, 192, 64]])
  expect([at(82, 22), at(87, 22), at(92, 22)]).toEqual([yellow, black, black])
  expect([at(107, 80), at(112, 80), at(187, 80), at(192, 80), at(150, 37), at(150, 122)]).toEqual([yellow, red, red, yellow, yellow, yellow])
  expect([at(102, 80), at(198, 80)]).toEqual([black, black])
}))

it.live("gives a shader the pixels of the sprite, how many there are, and numbers of every kind", () => Effect.gen(function*() {
  const Told = Draw2D.shader({
    name: "Told", uniforms: { one: "float", two: "vec2", three: "vec3", four: "vec4" },
    fragment: `vec4 shade(vec2 at) {
      if (at.y > 4.) return vec4(one, two.y, three.z, 1) * four.w;
      bool here = fract(at) == vec2(.5) && at.x > 2. && at.x < 4.;
      return vec4(here, size == vec2(8, 8), picture(vec2(-1, 1)).a + picture(vec2(8, 1)).a, 1);
    }`
  })
  const { at } = yield* shown(page(Draw2D.Sprite.add("S", {
    image: tiles(), region: [8, 0, 8, 8], x: 0, y: 0, width: 160, height: 160,
    shader: Told({ one: 1, two: [0, 0.6], three: [0, 0, 0.2], four: [0, 0, 0, 0.5] })
  })), Canvas.layer)
  // Each pixel of the picture is 20 wide here.
  expect([at(10, 30), at(60, 30), at(110, 30)]).toEqual([lime, yellow, lime])
  expect(at(80, 120)).toEqual([128, 77, 26].map(n => expect.closeTo(n, -0.5)))
}))

it.live("holds a color to its alpha, so a clear pixel does not shine", () => Effect.gen(function*() {
  const Bright = Draw2D.shader({ name: "Bright", fragment: "vec4 shade(vec2 at) { return vec4(9, 9, 9, at.x < 8. ? 0. : .4); }" })
  const { at } = yield* shown(page(Draw2D.Image.add("I", { image: tiles(), x: 0, y: 0, width: 160, height: 160, shader: Bright() })), Canvas.layer)
  expect([at(40, 80), at(120, 80)]).toEqual([black, [102, 102, 102]])
}))

it.live("cuts a part with a fraction, and one that leaves the picture, where a sprite without a shader does", () => Effect.gen(function*() {
  const image = slimes(), scene = (shader?: Draw2D.Shaded) => shown(page(Effect.gen(function*() {
    yield* Draw2D.Sprite.add("Fraction", { image, region: [16.5, 2.75, 8.5, 9.5], x: 0, y: 0, width: 85, height: 95, shader })
    yield* Draw2D.Sprite.add("Outside", { image, region: [-8, -8, 20, 20], x: 100, y: 0, width: 80, height: 80, shader })
    yield* Draw2D.Sprite.add("Beside", { image, region: [60, 0, 16, 16], x: 100, y: 90, width: 60, height: 60, shader })
    yield* Draw2D.Sprite.add("Nothing", { image, region: [0, 0, 0, 16], x: 0, y: 100, width: 60, height: 60, shader })
    yield* Draw2D.Image.add("Backwards", { image, x: 90, y: 155, width: -60, height: -50, shader })
  })), Canvas.layer)
  const without = yield* scene(), same = yield* scene(Same())
  /** The most that a color differs in a box. The edge of a plain sprite is mixed with its neighbours in the sheet, and is left out. */
  const off = (left: number, top: number, right: number, bottom: number) => {
    let most = 0
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) for (const [i, n] of without.at(x, y).entries()) most = Math.max(most, Math.abs(n - same.at(x, y)[i]!))
    }
    return most
  }
  const inside = [off(10, 10, 75, 85), off(136, 36, 176, 76), off(95, 85, 170, 160), off(0, 105, 25, 160), off(35, 110, 85, 150)]
  expect(Math.max(...inside)).toBeLessThanOrEqual(1)
  // The slime begins 1.5 pixels of 10 into the first, and is half clear from 5.25 on.
  expect([same.at(5, 30), same.at(40, 30), same.at(120, 40), same.at(140, 40), same.at(130, 120)]).toEqual([black, [32, 192, 64], black, red, black])
}))

it.live("makes a picture again when a number or the picture changed, and else not", () => inBrowser(Effect.gen(function*() {
  const seen = watched(), still = yield* bitmap(tiles()), moving = plain("red")
  let much = 0.2, image: CanvasImageSource = still, shader: Draw2D.Shaded | undefined
  const { draw, at } = yield* opened(Draw2D.Image.add("I", {
    image: Effect.sync(() => image), x: 0, y: 0, width: 160, height: 160, shader: Effect.sync(() => shader)
  }))
  const made = () => {
    const before = seen.made
    draw()
    return seen.made - before
  }
  expect([made(), at(40, 40)]).toEqual([0, red])
  const frame = (next: number) => {
    much = next
    // A game gives new numbers in every frame, and most are the same as before.
    shader = Red({ much })
    return made()
  }
  expect([frame(0.2), at(40, 40)]).toEqual([1, [51, 0, 0]])
  // The next frame may move it to a canvas that fits.
  frame(0.2)
  expect([frame(0.2), frame(0.2), at(40, 40)]).toEqual([0, 0, [51, 0, 0]])
  expect([frame(0.6), at(40, 40), frame(0.6)]).toEqual([1, [153, 0, 0], 0])
  // A canvas may show something else each time that it is drawn.
  image = moving.canvas
  shader = Same()
  expect([made(), at(40, 40)]).toEqual([1, red])
  moving.fill("lime")
  expect([made(), at(40, 40)]).toEqual([1, lime])
  shader = undefined
  expect([made(), at(40, 40)]).toEqual([0, lime])
})))

it.live("keeps the numbers of a shader when the game writes into its own", () => inBrowser(Effect.gen(function*() {
  const color: [number, number, number] = [1, 0, 0]
  const Fill = Draw2D.shader({ name: "Fill", uniforms: { color: "vec3" }, fragment: "vec4 shade(vec2 at) { return vec4(color, 1); }" })
  const before = Fill({ color })
  color[2] = 1
  let shader = before
  const { draw, at } = yield* opened(Draw2D.Image.add("I", { image: tiles(), x: 0, y: 0, width: 160, height: 160, shader: Effect.sync(() => shader) }))
  draw()
  expect(at(40, 40)).toEqual(red)
  shader = Fill({ color })
  draw()
  expect(at(40, 40)).toEqual([255, 0, 255])
})))

it.live("draws hundreds of pictures, each with its own numbers, while they come and go", () => inBrowser(Effect.gen(function*() {
  const seen = watched(), image = yield* bitmap(plain("lime", 24, 24).canvas), all = Array.from({ length: 400 }, (_, i) => i)
  let count = 0, blue = 0
  const Shade = Draw2D.shader({
    name: "Shade", uniforms: { red: "float", blue: "float" }, fragment: "vec4 shade(vec2 at) { return vec4(red, picture(at).g, blue, 1); }"
  })
  const { draw, look } = yield* opened(Effect.forEach(all, i => Draw2D.Image.add(`I${i}`, {
    image: Effect.sync(() => i < count ? image : undefined), x: 8 * (i % 20), y: 8 * Math.floor(i / 20), width: 8, height: 8,
    shader: Effect.sync(() => Shade({ red: i % 256 / 255, blue }))
  }), { discard: true }))
  const drawn = (next: number) => {
    count = next
    seen.shown.length = 0
    draw()
    const { at } = look()
    expect(all.map(i => at(8 * (i % 20) + 4, 8 * Math.floor(i / 20) + 4))).toEqual(all.map(i => i < count ? [i % 256, 255, 255 * blue] : black))
    return seen.shown
  }
  for (const next of [1, 90, 400, 400]) drawn(next)
  // The room for them follows how many there are. So all go to the renderer at once, on one canvas that is mostly full.
  for (const next of [400, 60]) {
    drawn(next)
    drawn(next)
    blue = 1 - blue
    const shown = drawn(next)
    expect(shown).toHaveLength(1)
    expect(shown[0]!.width * shown[0]!.height).toBeLessThan(1.6 * next * 26 * 26)
  }
  drawn(0)
  drawn(60)
})))

it.live("two surfaces do not touch each other's pictures", () => inBrowser(Effect.gen(function*() {
  const seen = watched(), image = yield* bitmap(tiles())
  let left = 0.2, right = 0.6
  const one = (much: () => number) => opened(Draw2D.Image.add("I", { image, x: 0, y: 0, width: 160, height: 160, shader: Effect.sync(() => Red({ much: much() })) }))
  const a = yield* one(() => left), b = yield* one(() => right)
  a.draw()
  b.draw()
  a.draw()
  expect([a.at(40, 40), b.at(40, 40)]).toEqual([[51, 0, 0], [153, 0, 0]])
  right = 1
  b.draw()
  a.draw()
  expect([a.at(40, 40), b.at(40, 40)]).toEqual([[51, 0, 0], red])
  left = 0
  a.draw()
  b.draw()
  expect([a.at(40, 40), b.at(40, 40)]).toEqual([black, red])
  // So the one does not make the other run again.
  const { made } = seen
  a.draw()
  b.draw()
  expect(seen.made).toBe(made)
})))

it.live("takes a shader that is defined between two frames, and one that is defined while a frame is drawn", () => inBrowser(Effect.gen(function*() {
  let shader: Draw2D.Shaded | undefined
  const { draw, at } = yield* opened(Effect.gen(function*() {
    yield* Draw2D.Image.add("I", { image: tiles(), x: 0, y: 0, width: 80, height: 80, shader: Effect.sync(() => shader) })
    yield* Draw2D.Image.add("J", {
      image: tiles(), x: 80, y: 0, width: 80, height: 80,
      shader: Effect.sync(() => Draw2D.shader({ name: "Late", fragment: "vec4 shade(vec2 at) { return vec4(0, 0, 1, 1); }" })())
    })
  }))
  draw()
  expect([at(20, 20), at(100, 20)]).toEqual([red, blue])
  shader = Draw2D.shader({ name: "Next", fragment: "vec4 shade(vec2 at) { return vec4(0, 1, 0, 1); }" })()
  draw()
  expect([at(20, 20), at(100, 20)]).toEqual([lime, blue])
})))

it.live("draws nothing of an element that is loading, and then what it shows", () => inBrowser(Effect.gen(function*() {
  const image = new Image()
  image.src = tiles().toDataURL()
  const { draw, at } = yield* opened(Draw2D.Image.add("I", { image, x: 0, y: 0, width: 160, height: 160, shader: White({ amount: 0.2 }) }))
  if (!image.complete) {
    draw()
    expect(at(40, 40)).toEqual(black)
  }
  yield* Effect.promise(() => image.decode())
  draw()
  expect(at(40, 40)).toEqual([255, 51, 51])
  // It loads something else, and is the same element.
  image.src = plain("blue").canvas.toDataURL()
  draw()
  yield* Effect.promise(() => image.decode())
  draw()
  expect(at(40, 40)).toEqual([51, 51, 255])
})))

it.live("reads a video again for each frame", () => inBrowser(Effect.gen(function*() {
  const { canvas, fill } = plain("red", 64, 64), video = document.createElement("video")
  video.muted = true
  video.srcObject = canvas.captureStream()
  yield* Effect.addFinalizer(() => Effect.sync(() => { video.srcObject = null }))
  const { draw, at } = yield* opened(Draw2D.Image.add("I", { image: video, x: 0, y: 0, width: 160, height: 160, shader: Same() }))
  void video.play()
  const until = (color: string, seen: (at: readonly number[]) => boolean) => Effect.promise(() => vi.waitFor(() => {
    fill(color)
    draw()
    expect(seen(at(40, 40))).toBe(true)
  }, { timeout: 8000, interval: 30 }))
  yield* until("red", ([r, g]) => r! > 180 && g! < 80)
  yield* until("lime", ([r, g]) => r! < 80 && g! > 180)
})))

it.live("draws a picture that is too large for the card without the shader, and says so once", () => inBrowser(Effect.gen(function*() {
  const wide = plain("lime", 8193, 2), warned = vi.mocked(console.warn)
  const { draw, at } = yield* opened(Effect.gen(function*() {
    yield* Draw2D.Image.add("Wide", { image: wide.canvas, x: 0, y: 0, width: 200, height: 40, shader: White({ amount: 1 }) })
    yield* Draw2D.Image.add("Other", { image: tiles(), x: 0, y: 40, width: 160, height: 100, shader: White({ amount: 1 }) })
  }))
  draw()
  draw()
  expect([at(100, 20), at(40, 60)]).toEqual([lime, white])
  expect(warned.mock.calls.map(String)).toEqual([expect.stringContaining("8193 by 2 pixels is too large for the shader White")])
})))

// ---- What goes wrong

/** Run a page as a game does, and give why it ended. Nothing when it goes on. */
const ended = (make: Effect.Effect<any, never, any>) => Effect.gen(function*() {
  const element = yield* stage
  let frames = 0
  const counted = Effect.andThen(make, Node.frame(() => Effect.sync(() => void frames++)))
  // One that fails does so in its first frame.
  const goesOn = Effect.promise(() => vi.waitFor(() => expect(frames).toBeGreaterThan(4), { timeout: 20_000, interval: 5 }))
  const exit = yield* Effect.exit(Effect.raceFirst(Browser.run(Browser.surface(page(counted), { size }) as any, element) as Effect.Effect<never>, goesOn))
  return Exit.isFailure(exit) ? Cause.squash(exit.cause) as { readonly _tag: string; readonly cause: unknown } : undefined
})
const sprite = (shader: Draw2D.Shaded | undefined, image: CanvasImageSource = tiles()) =>
  Draw2D.Image.add("I", { image, x: 0, y: 0, width: 16, height: 16, shader })

it.live("a wrong shader ends the page before its first picture, with the line of its author", () => inBrowser(Effect.gen(function*() {
  const Wrong = Draw2D.shader({
    name: "Dissolve", uniforms: { gone: "float" },
    fragment: `vec4 shade(vec2 at) {
      vec4 c = picture(at);
      return c * gome;
    }`
  })
  // No sprite uses it, so a page without it goes on after that was said.
  const first = yield* ended(sprite(White({ amount: 1 })))
  expect(first).toMatchObject({ _tag: "PaintFailed", cause: { _tag: "ShaderError", shader: "Dissolve" } })
  expect(first!.cause).toBeInstanceOf(Draw2D.ShaderError)
  expect((first!.cause as Error).message).toMatch(/^The shader Dissolve does not compile\nline 3: 'gome' : undeclared identifier\n {4}return c \* gome;/)
  expect(yield* ended(sprite(White({ amount: 1 })))).toBeUndefined()
  // One that uses it ends every time, and hears which node that is.
  for (const _ of [1, 2]) {
    expect(yield* ended(sprite(Wrong({ gone: 1 })))).toMatchObject({ _tag: "PaintFailed", cause: { _tag: "NodeFailed", cause: { _tag: "ShaderError" } } })
  }
  expect(yield* ended(sprite(undefined))).toBeUndefined()
})))

it.live("says of each of two wrong shaders that it is wrong", () => inBrowser(Effect.gen(function*() {
  Draw2D.shader({ name: "Untyped", fragment: "vec4 shade(vec2 at) { return 1; }" })
  Draw2D.shader({ name: "Unnamed", uniforms: { float: "float" }, fragment: "vec4 shade(vec2 at) { return vec4(0); }" })
  const said = []
  for (const _ of [1, 2, 3]) said.push((yield* ended(sprite(undefined)))?.cause)
  expect(said).toEqual([expect.objectContaining({ shader: "Untyped" }), expect.objectContaining({ shader: "Unnamed" }), undefined])
})))

it.live("a picture from another site ends the page each time, and a canvas without a shader draws it", () => inBrowser(Effect.gen(function*() {
  const session = cdp(), body = tiles().toDataURL("image/png").split(",")[1]!
  const answer = ({ requestId }: { readonly requestId: string }) => void session.send("Fetch.fulfillRequest", {
    requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "image/png" }], body
  })
  yield* Effect.acquireRelease(
    Effect.promise(async () => {
      session.on("Fetch.requestPaused", answer)
      await session.send("Fetch.enable", { patterns: [{ urlPattern: "http://other.test/*" }] })
    }),
    () => Effect.promise(async () => {
      session.off("Fetch.requestPaused", answer)
      await session.send("Fetch.disable")
    })
  )
  const image = new Image()
  let tries = 0
  // A page can still ask the network for a moment after that, where there is no such site.
  yield* Effect.promise(() => vi.waitFor(() => {
    image.src = `http://other.test/tiles.png?${tries++}`
    return image.decode()
  }, { timeout: 8000, interval: 20 }))
  expect(yield* ended(sprite(undefined, image))).toBeUndefined()
  for (const _ of [1, 2]) expect(yield* ended(sprite(White({ amount: 1 }), image))).toMatchObject({ _tag: "PaintFailed", cause: { name: "SecurityError" } })
})))
