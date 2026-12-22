/**
 * Lighting rules that only the OLD renderer surface can drive: `Scene.define`, `Session.open`,
 * `BrowserHost.mountEffect`/`attach`, and the `adapter.open(canvas, size, time)` + `device.present(batches, focus,
 * time)` escape hatch that the kernel's painted panel does not expose on its type. Phase 6 deletes this file with
 * them.
 *
 * `@arcadekit/three`, `RenderGraph` and `examples/lighting` all stay. The kernel keeps the surface half of these
 * rules in `test/browser/lighting.test.ts: surface tint samples the configured background in linear color` (a
 * configured graph and background reaching real pixels through `Screen.run`) and in
 * `test/browser/scene-renderers.test.ts: Three draws a kernel scene on a real surface` and
 * `: the canvas adapter puts the kernel scene's pixels on the surface`.
 *
 * What has no kernel form today, and so is NOT ported (see the report and COVERAGE.md):
 *  - a caller-driven device: `adapter.open` and `present(batches, focus, time)` with explicit batch ids and a focus,
 *    which is how the two "restores the caller's target and state" and "rebinding a retained camera" cases drive a
 *    renderer they do not own. The kernel panel's `open(canvas)` is untyped and its `present` takes other arguments.
 *  - a detached preview that the test resizes itself (`view.resize([96, 64])`) and that survives WebGL context loss
 *    and restoration, and nesting one scene's Three view inside its parent's on a single surface
 *    (`h.children.left(Board)`), which the first two cases need.
 */
import { Effect, Schema } from "effect"
import { expect, test } from "vitest"
import * as T from "three"
import { Scene, Session } from "arcadekit"
import { Browser, BrowserHost } from "arcadekit/browser"
import { RenderGraph, Three } from "@arcadekit/three"
import { outline } from "../../examples/lighting/lighting-three.ts"

const size = [64, 64] as const
const Tile = Scene.define({ name: "Tile", props: Schema.Struct({ x: Schema.Number }) }).logic({})
const Pair = Scene.define({
  name: "Pair", children: () => ({
    left: Scene.child(Tile, { props: { x: -.5 } }),
    right: Scene.child(Tile, { props: { x: .5 } })
  })
}).logic({})

function pixel(canvas: HTMLCanvasElement, x: number, y: number) {
  const gl = canvas.getContext("webgl2")!
  const p = new Uint8Array(4)
  gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, p)
  expect(gl.getError()).toBe(gl.NO_ERROR)
  return Array.from(p.slice(0, 3))
}

function event(canvas: HTMLCanvasElement, name: string) {
  return new Promise<void>(resolve => canvas.addEventListener(name, () => resolve(), { once: true }))
}

// Two red surfaces share a boundary at x. Only depth distinguishes them.
const ink = outline({ ink: [0, 1, 0], threshold: .5 })
const red = [255, 0, 0], green = [0, 255, 0]

test("a preview and a borrowed session draw the same depth edge across resize, recovery and remount", async () => {
  const world = RenderGraph.panel()
  const canvas = document.createElement("canvas")
  const frames: T.WebGLRenderTarget[] = []
  let flat = false
  const graph = RenderGraph.shader({
    uniforms: {
      picture: world.pipe(ink),
      gain: ({ target, renderer, scene, camera }) => {
        expect(camera).toBeInstanceOf(T.PerspectiveCamera)
        expect(scene.getObjectByName("eye")).toBe(camera)
        expect(renderer.getRenderTarget()).toBeNull()
        expect(target.depthTexture?.image.width).toBe(renderer.domElement.width)
        expect(target.depthTexture?.image.height).toBe(renderer.domElement.height)
        frames.push(target)
        return 1
      }
    },
    fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * gain; }"
  })
  const Board = Three.configure({ graph, preserveDrawingBuffer: true }).scene(Tile).make({
    size, view: h => [
      h.camera("eye", { panel: world }),
      h.plane("far", { position: [0, 0, -1], scale: 12, color: 0xff0000 }),
      h.plane("near", { position: [.5, 0, flat ? -1 : 1], color: 0xff0000 })
    ]
  })
  const state = Tile.initial({ x: 0 })
  const preview = (recover: boolean) => Effect.scoped(Effect.gen(function*() {
    const view = yield* Board.open(canvas)
    const draw = () => view.draw(1, {
      ...state, slots: [0], size: [canvas.width, canvas.height], alpha: 1, dropped: 0, backlog: 0, lerp: f => f(state.model)
    }, 0)
    draw()
    expect(pixel(canvas, 32, 32)).toEqual(green)
    expect(pixel(canvas, 31, 32)).toEqual(red)
    expect(pixel(canvas, 33, 32)).toEqual(red)
    if (!recover) return
    flat = true
    view.resize([96, 64])
    draw()
    expect(pixel(canvas, 48, 32)).toEqual(red)
    flat = false
    const ext = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!
    const lost = event(canvas, "webglcontextlost")
    ext.loseContext()
    yield* Effect.promise(() => lost)
    view.resize([80, 72])
    draw()
    expect(frames).toHaveLength(2)
    const restored = event(canvas, "webglcontextrestored")
    yield* Effect.sleep("80 millis")
    ext.restoreContext()
    yield* Effect.promise(() => restored)
    draw()
    expect(pixel(canvas, 40, 36)).toEqual(green)
    expect(frames).toHaveLength(3)
    expect(frames[2]).not.toBe(frames[1])
    expect(frames[2]!.depthTexture).not.toBe(frames[1]!.depthTexture)
  }))
  await Effect.runPromise(preview(true))
  await Effect.runPromise(preview(false))
  expect(frames).toHaveLength(4)
  expect(frames[3]).not.toBe(frames[2])

  const root = document.body.appendChild(document.createElement("div"))
  try {
    await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const session = yield* Session.open(Tile, { x: 0 })
      const Screen = Browser.scene(Tile).make({ view: h => h.viewport(Board) })
      yield* BrowserHost.attach(Screen, session, root)
      yield* Effect.promise(() => expect.poll(() => frames.length).toBeGreaterThan(4))
      expect(pixel(root.querySelector("canvas")!, 32, 32)).toEqual(green)
      expect(yield* session.read(s => s.tick)).toBe(0)
    })))
    expect(root.childElementCount).toBe(0)
  } finally { root.remove() }
})

test("shared shader branches run once per placement, in front of earlier panels and behind the HUD", async () => {
  const world = RenderGraph.panel()
  const targets = new Set<T.WebGLRenderTarget>()
  const calls: string[] = []
  let retired = 0
  const picture = RenderGraph.shader({
    uniforms: {
      picture: world.pipe(ink),
      gain: ({ camera, target }) => {
        calls.push(camera.name)
        targets.add(target)
        target.addEventListener("dispose", () => retired++)
        return 1
      }
    },
    fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * gain; }"
  })
  const scaled = RenderGraph.shader({
    uniforms: { picture }, scale: .25, fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv); }"
  })
  const graph = RenderGraph.shader({
    uniforms: { picture, scaled },
    fragment: "vec4 shade(vec2 uv) { return vec4(texture2D(picture, uv).rgb, texture2D(scaled, uv).a); }"
  })
  const Board = Three.scene(Tile).make({
    view: h => [
      h.camera(String(h.props.x), { panel: world, projection: "orthographic", height: 2 }),
      h.plane("far", { position: [h.props.x, 0, -1], color: 0xff0000 }),
      h.plane("near", { position: [h.props.x + .25, 0, 1], scale: .5, color: 0xff0000 })
    ]
  })
  const Screen = Three.configure({ graph, preserveDrawingBuffer: true }).scene(Pair).make({
    size, view: h => [
      h.children.left(Board), h.children.right(Board),
      h.camera("hud", { projection: "orthographic", height: 2 }),
      h.plane("label", { scale: [2, .1, 1], color: 0x0000ff })
    ]
  })
  const canvas = document.createElement("canvas")
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const host = yield* BrowserHost.mountEffect(Screen, {}, canvas)
    expect(calls).toEqual(["-0.5", "0.5"])
    expect(targets.size).toBe(2)
    for (const x of [16, 48]) {
      expect(pixel(canvas, x, 36)).toEqual(green)
      expect(pixel(canvas, x, 32)).toEqual([0, 0, 255])
    }
    yield* host.stop
  })))
  expect(retired).toBe(2)
})

test("a color-only surface runs once and restores the caller's target and state when a uniform throws", async () => {
  const canvas = document.createElement("canvas")
  const output = new T.WebGLRenderTarget(80, 40)
  let renderer: T.WebGLRenderer
  let calls = 0
  const quarter = RenderGraph.shader({
    scale: .25, uniforms: {
      picture: RenderGraph.surface(),
      gain: frame => {
        calls++
        expect(frame.target.depthTexture).toBeNull()
        expect(frame.renderer.getRenderTarget()!.width).toBe(20)
        expect(frame.time).toBe(1.5)
        if (calls === 2) {
          renderer.setRenderTarget(null)
          renderer.setClearColor(0xff0000, .25)
          renderer.setScissorTest(true)
          renderer.autoClear = false
          throw new Error("bad gain")
        }
        return 1
      }
    }, fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * gain; }"
  })
  const graph = RenderGraph.shader({
    uniforms: { quarter }, fragment: "vec4 shade(vec2 uv) { return texture2D(quarter, uv); }"
  })
  const { adapter } = Three.configure({
    graph, beforeRender(_scene, _camera, device) {
      renderer = device
      renderer.setRenderTarget(output)
      renderer.autoClear = true
    }
  }).scene(Tile).make({ size, view: () => [] })
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const device = yield* adapter.open(canvas, size, 0)
    const draw = () => device.present([{ id: 1, nodes: [] }, { id: 2, nodes: [] }], 2, 1500)
    try {
      draw()
      expect(calls).toBe(1)
      expect(draw).toThrow("bad gain")
      expect(renderer.getRenderTarget()).toBe(output)
      expect(renderer.getClearAlpha()).toBe(1)
      expect(renderer.getClearColor(new T.Color()).getHex()).toBe(0)
      expect(renderer.getScissorTest()).toBe(false)
      expect(renderer.autoClear).toBe(true)
      draw()
      expect(calls).toBe(3)
    } finally { output.dispose() }
  })))
})

test("rebinding a retained camera releases its graph and preserves translucent panel blending", async () => {
  const world = RenderGraph.panel(), other = RenderGraph.panel()
  let draws = 0, retired = 0
  const graph = RenderGraph.shader({
    uniforms: {
      picture: world.color,
      gain: ({ target }) => {
        expect(target.depthTexture).toBeNull()
        draws++
        target.addEventListener("dispose", () => retired++)
        return 1
      }
    },
    fragment: "vec4 shade(vec2 uv) { return texture2D(picture, uv) * gain; }"
  })
  const canvas = document.createElement("canvas")
  const { adapter } = Three.configure({ graph, preserveDrawingBuffer: true, background: 0x0000ff })
    .scene(Tile).make({ size, view: () => null })
  const h = adapter.draw
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const device = yield* adapter.open(canvas, size, 0)
    function show(panel: RenderGraph.Panel) {
      device.present([{ id: 1, nodes: [
        h.camera("eye", { panel }),
        h.plane("tile", { color: 0xff0000, opacity: .5 })
      ] }], 1, 0)
      const [r, g, b] = pixel(canvas, 32, 32)
      expect(r).toBeCloseTo(128, -1)
      expect(g).toBe(0)
      expect(b).toBeCloseTo(128, -1)
    }
    show(world)
    show(other)
    expect([draws, retired]).toEqual([1, 1])
    show(world)
  })))
  expect([draws, retired]).toEqual([2, 2])
})
