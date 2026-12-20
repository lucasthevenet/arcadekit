import { Particles } from "arcadekit/particles"
import { vi } from "vitest"
import { Effect } from "effect"
import * as P from "pixi.js"
import * as T from "three"
import { Input } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { BrowserHost, type Renderer } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { Rink } from "../examples/rink/rink.ts"
import { Art } from "../examples/assets/assets.ts"
import { model, triangle } from "./triangle.ts"

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

const wait = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

function event(canvas: HTMLCanvasElement, name: string) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(name + " timed out")), 6000)
    canvas.addEventListener(name, () => { clearTimeout(timer); resolve() }, { once: true })
  })
}

function checkKeys<N>(
  device: Renderer.Device<N>, a: N, b: N, changed: N, children: () => readonly { parent: unknown }[]
) {
  function show(id: number, ...nodes: N[]) {
    device.present([{ id, nodes }], id, 0)
    return children()
  }
  const [left, right] = show(1, a, b)
  check(left && right && left !== right, "distinct siblings")
  const reordered = show(1, b, a)
  check(reordered[0] === right && reordered[1] === left, "reordered siblings")
  const [replacement] = show(1, changed)
  check(replacement && replacement !== left && !left.parent && !right.parent, "removed and incompatible nodes")
  const [fresh] = show(2, changed)
  check(fresh && fresh !== replacement && !replacement.parent, "same key in a new scene instance")
  let duplicate = false
  try { show(2, a, a) } catch (error) { duplicate = error instanceof TypeError && /Duplicate render key/.test(error.message) }
  check(duplicate, "duplicate siblings")
}

/** Advance the real host with explicit repaint times. */
export function run(name: "Pixi" | "Three") {
  const canvas = document.body.appendChild(document.createElement("canvas"))
  const frames = new Map<number, FrameRequestCallback>()
  let id = 0
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frames.set(++id, cb); return id })
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id) })
  async function frame(time: number) {
    const callbacks = Array.from(frames.values())
    frames.clear()
    for (const callback of callbacks) callback(time)
    await wait()
  }

  const size = [320, 180] as const
  const bindings = { steer: Input.keys("ArrowLeft", "ArrowRight") }
  const geometry = new T.BoxGeometry()
  const material = new T.MeshBasicMaterial()
  let marker: P.Container | T.Object3D | undefined
  let batch: P.Particle | T.InstancedBufferAttribute | undefined
  let disposed = 0
  let device: T.WebGLRenderer | undefined
  let presentations = 0
  let count = 2, scale = 1

  const dust = Particles.make({ capacity: 3, lifetime: [8, 10], speed: [0, 0], direction: 0, spread: 0,
    size: [6, 6], colors: [0xffff00] })
  dust.burst({ x: 43, y: 45 }, 1)
  const pixi = Pixi.configure({
    preserveDrawingBuffer: true, resolution: () => scale,
    beforeRender(stage) {
      presentations++
      marker = stage.getChildByLabel("marker", true) ?? undefined
      const sparks = stage.getChildByLabel("sparks", true) as P.ParticleContainer<P.Particle>
      check(sparks.particleChildren.length === count, "particle count")
      const rendered = stage.getChildByLabel("dust", true) as P.ParticleContainer<P.Particle>
      check(rendered.particleChildren[0]?.x === 43 && rendered.particleChildren[0]?.tint === 0xffff00, "particle writer")
      batch = sparks.particleChildren[0]
    }
  }).scene(Rink).withAssets({ car: Art.car }).make({
    size, profiles: [{ name: "Controls", bindings }],
    view: (h, model) => h.container("track",
      h.rect("marker", { x: model.x - 2, y: 88, width: 4, height: 4, fill: 0xff0000 }),
      h.sprite("car", h.assets.car, { x: 10, y: 20, frame: [0, 0, 12, 8] }),
      h.text("score", String(h.tick), { x: 50 }),
      h.batch("dust", h.assets.car, dust.count, dust.sprite(24, 16)),
      h.batch("sparks", h.assets.car, count, (p, i) => { p.x = 64 + i * 30; p.y = 12 }))
  })
  const three = Three.configure({
    preserveDrawingBuffer: true, resolution: () => scale,
    beforeRender(scene, camera, renderer) {
      presentations++
      device = renderer
      check(camera instanceof T.OrthographicCamera, "active camera")
      const orientation = scene.getObjectByName("orientation")
      check(orientation?.quaternion.y === Math.SQRT1_2 && orientation.quaternion.w === Math.SQRT1_2, "XYZW quaternion")
      const next = scene.getObjectByName("marker")
      check(next instanceof T.Mesh, "missing mesh")
      if (marker !== next) next.geometry.addEventListener("dispose", () => disposed++)
      marker = next
      const sparks = scene.getObjectByName("sparks")
      check(sparks instanceof T.InstancedMesh && sparks.count === count, "instance count")
      batch = sparks.instanceMatrix
    }
  }).scene(Rink).withAssets({ triangle: model(triangle) }).make({
    size, profiles: [{ name: "Controls", bindings }],
    view: (h, model) => h.group("track",
      h.group("orientation", { quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }),
      h.camera("camera", { projection: "orthographic", height: h.size[1] }),
      h.plane("marker", { position: [model.x - h.size[0] / 2, h.size[1] / 2 - 90, 0], scale: 4, color: 0xff0000 }),
      h.model("triangle", h.assets.triangle, { position: [-60, 60, 0], scale: 12 }),
      h.instances("sparks", geometry, material, count, (m, i) => { m.makeTranslation(40 + i, 40, 0) }))
  })

  return Effect.scoped(Effect.gen(function*() {
    const handle = name === "Pixi"
      ? yield* BrowserHost.mountEffect(pixi, {}, canvas)
      : yield* BrowserHost.mountEffect(three, {}, canvas)
    const gl = canvas.getContext("webgl2")!
    function red(x: number) {
      const pixel = new Uint8Array(4)
      gl.readPixels(x, canvas.height - 90, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
      return pixel[0]! > 230 && pixel[1]! < 20 && pixel[2]! < 20
    }
    const first = marker
    const buffer = batch
    check(first && buffer && red(160), "initial frame")
    yield* Effect.promise(() => frame(0))
    count = 1
    canvas.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft" }))
    yield* Effect.promise(() => frame(70))
    canvas.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft" }))
    const x = yield* handle.read(s => s.model.x)
    check(x === 152 && red(x) && !red(160), "movement and clearing")
    check(marker === first && batch === buffer, "object and buffer reuse")
    yield* handle.resize([360, 200])
    yield* Effect.promise(() => frame(85))
    check(canvas.width === 360 && canvas.height === 200 && red(x), "resize")

    scale = .5
    yield* Effect.promise(() => frame(90))
    check(Number(canvas.width) === 180 && Number(canvas.height) === 100, "dynamic pixel ratio")
    const scaled = new Uint8Array(4)
    gl.readPixels(x / 2, 55, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, scaled)
    check(scaled[0]! > 230 && scaled[1]! < 20 && scaled[2]! < 20, "logical position after scaling")
    scale = 1
    yield* Effect.promise(() => frame(95))
    check(red(x), "restored resolution")
    const cycles = 5
    for (let i = 0; i < cycles; i++) {
      const ext = gl.getExtension("WEBGL_lose_context")!
      const previous: typeof marker = marker
      const before = presentations
      const tick = yield* handle.read(s => s.tick)
      const lost = event(canvas, "webglcontextlost")
      ext.loseContext()
      yield* Effect.promise(() => lost.then(() => wait(80)))
      yield* handle.resize([370 + i, 200])
      yield* Effect.promise(() => frame(100 + i * 32))
      check(gl.isContextLost() && presentations === before, "present while lost")
      check((yield* handle.read(s => s.tick)) > tick, "clock stopped during context loss")
      const restored = event(canvas, "webglcontextrestored")
      ext.restoreContext()
      yield* Effect.promise(() => restored.then(() => wait(80)))
      yield* Effect.promise(() => frame(116 + i * 32))
      check(gl.drawingBufferWidth === 370 + i, "pending resize")
      check(marker !== previous && red(x) && !red(160) && gl.getError() === 0, "restoration " + i)
    }
    yield* handle.stop
    if (name === "Three") {
      check(disposed === cycles + 1, "mesh retirement")
      const error = gl.getError()
      check(device?.info.memory.geometries === 0 && !error, "remaining geometries " + device?.info.memory.geometries + ", GL error " + error)
    } else {
      check(marker instanceof P.Container && marker.destroyed, "stage retirement")
    }
    check(!canvas.hasAttribute("tabindex") && !frames.size, "host cleanup")
    check(!gl.isContextLost(), "stopped renderer lost the shared context")
    const again = name === "Pixi"
      ? yield* BrowserHost.mountEffect(pixi, {}, canvas)
      : yield* BrowserHost.mountEffect(three, {}, canvas)
    check(!gl.isContextLost() && red(160) && gl.getError() === 0, "same-canvas remount")
    yield* again.stop
    geometry.dispose()
    material.dispose()
    check(gl.getError() === 0, "release of borrowed resources")
    check(!canvas.hasAttribute("tabindex") && !frames.size, "remount cleanup")
    yield* Effect.scoped(Effect.gen(function*() {
      if (name === "Pixi") {
        let children: readonly P.Container[] = []
        const { adapter } = Pixi.configure({ beforeRender(stage) { children = stage.children[0]!.children } })
          .scene(Rink).make({ size, view: () => [] })
        const h = adapter.draw
        checkKeys(yield* adapter.open(canvas, size, 0),
          h.container("a"), h.container("b"), h.circle("a", { radius: 4, fill: 0xff0000 }), () => children)
      } else {
        let children: readonly T.Object3D[] = []
        const { adapter } = Three.configure({ beforeRender(scene) { children = scene.children } })
          .scene(Rink).make({ size, view: () => [] })
        const h = adapter.draw
        checkKeys(yield* adapter.open(canvas, size, 0),
          h.group("a"), h.group("b"), h.box("a"), () => children)
      }
    }))
    check(!frames.size && gl.getError() === 0, "key test cleanup")
    return { x, cycles, presentations, pendingFrames: frames.size }
  })).pipe(Effect.provide(Asset.layer({ maxEntries: 0 })), Effect.timeout("20 seconds"))
}
