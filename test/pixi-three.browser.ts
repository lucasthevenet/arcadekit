import { Particles } from "arcadekit/particles"
import { Effect } from "effect"
import * as P from "pixi.js"
import * as T from "three"
import { Input, Node, Session } from "arcadekit"
import type { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Pixi } from "@arcadekit/pixi"
import { Draw3D, Three } from "@arcadekit/three"
import { Art } from "../packages/arcadekit/test/fixtures/assets/assets.ts"
import { PadKeys, Rink, RinkGame } from "../packages/arcadekit/test/fixtures/rink/rink.ts"
import { present, presentUntil, services, stage } from "../packages/arcadekit/test/surfaces.ts"
import { model, triangle } from "../packages/three/test/triangle.ts"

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

/** The rules every adapter keeps about the keys of one list, seen in the native objects it holds. */
const checkKeys = <N, E, PR>(
  handle: Browser.Handle<E, PR>, show: (...nodes: N[]) => void, a: N, b: N, changed: N,
  children: () => readonly { parent: unknown }[]
) => Effect.gen(function*() {
  const drawn = (...nodes: N[]) => {
    show(...nodes)
    present(handle)
    return children()
  }
  show(a, b)
  yield* presentUntil(handle, () => children().length === 2)
  const [left, right] = children()
  check(left && right && left !== right, "distinct siblings")
  const reordered = drawn(b, a)
  check(reordered[0] === right && reordered[1] === left, "reordered siblings")
  const [replacement] = drawn(changed)
  check(replacement && replacement !== left && !left.parent && !right.parent, "removed and incompatible nodes")
  // A node that repeats a key is a bug in the game, so the frame fails with the reason.
  show(a, a)
  const failed = handle.draw({ alpha: 1, dropped: 0, backlog: 0 }, 0)
  check(failed?._tag === "PaintFailed" && failed.cause instanceof TypeError &&
    /Duplicate render key/.test(failed.cause.message), "duplicate siblings")
})

/** One surface through movement, scaling, repeated context loss, a teardown and a second mount. */
export function run(name: "Pixi" | "Three") {
  const size = [320, 180] as const
  const geometry = new T.BoxGeometry()
  const material = new T.MeshBasicMaterial()
  let marker: P.Container | T.Object3D | undefined
  let batch: P.Particle | T.InstancedBufferAttribute | undefined
  let disposed = 0
  let device: T.WebGLRenderer | undefined
  let presentations = 0
  /** Where the skater was in the last draw. */
  let x = 0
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
  }).layer
  class PixiRink extends Node.Service<PixiRink>()("PixiRink", {
    make: Effect.fnUntraced(function*(rink: Node.Observed<typeof Rink>) {
      const car = yield* Node.load(Art.car)
      yield* Pixi.paint(Effect.fnUntraced(function*(h) {
        const image = (yield* car)!
        x = yield* rink.x
        return h.container("track",
          h.rect("marker", { x: x - 2, y: 88, width: 4, height: 4, fill: 0xff0000 }),
          h.sprite("car", image, { x: 10, y: 20, frame: [0, 0, 12, 8] }),
          h.text("score", String(x), { x: 50 }),
          h.batch("dust", image, dust.count, dust.sprite(24, 16)),
          h.batch("sparks", image, count, (p, i) => { p.x = 64 + i * 30; p.y = 12 }))
      }))
    })
  }) {}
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
  }).layer
  const shape = model(triangle)
  class ThreeRink extends Node.Service<ThreeRink>()("ThreeRink", {
    make: Effect.fnUntraced(function*(rink: Node.Observed<typeof Rink>) {
      const flag = yield* Node.load(shape)
      yield* Draw3D.Camera.add("Camera", { projection: "orthographic", height: size[1], near: -5 })
      yield* Three.paint(Effect.fnUntraced(function*(h) {
        x = yield* rink.x
        return h.group("track",
          h.group("orientation", { quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }),
          h.plane("marker", { position: [x - h.size[0] / 2, h.size[1] / 2 - 90, 0], scale: 4, color: 0xff0000 }),
          h.model("triangle", (yield* flag)!, { position: [-60, 60, 0], scale: 12 }),
          h.instances("sparks", geometry, material, count, (m, i) => { m.makeTranslation(40 + i, 40, 0) }))
      }))
    })
  }) {}

  /** Nothing is drawn before the picture is there, so every frame has all of the shapes. */
  const table = <A, R>(follow: (match: Session.MatchOf<typeof RinkGame>) => Effect.Effect<void, never, R>, picture: Asset.Ref<A>) => {
    class Table extends Node.Service<Table>()("Table", {
      make: Effect.fnUntraced(function*() {
        yield* follow(yield* Session.add("Match", RinkGame))
        return { ready: Effect.map(yield* Node.load(picture), one => one !== undefined) }
      })
    }) {}
    return Browser.surface(Table, { size, until: table => table.ready })
  }
  const onPixi = table(match => Node.follow(Rink, PixiRink, { in: match }), Art.car)
  const onThree = table(match => Node.follow(Rink, ThreeRink, { in: match }), shape)
  const input = Input.layer(PadKeys)
  const mount = (element: Element) => name === "Pixi"
    ? Effect.provide(Browser.attach(onPixi, element), [pixi, input])
    : Effect.provide(Browser.attach(onThree, element), [three, input])

  return Effect.gen(function*() {
    const cycles = 5
    const reached = yield* Effect.scoped(Effect.gen(function*() {
      const element = yield* stage
      const handle = yield* mount(element)
      yield* presentUntil(handle, () => presentations > 0)
      const canvas = element.querySelector("canvas")!
      const gl = canvas.getContext("webgl2")!
      function red(x: number) {
        const pixel = new Uint8Array(4)
        gl.readPixels(x, canvas.height - 90, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        return pixel[0]! > 230 && pixel[1]! < 20 && pixel[2]! < 20
      }
      const first = marker
      const buffer = batch
      check(first && buffer && red(160), "initial frame")
      count = 1
      element.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", bubbles: true }))
      for (let i = 0; i < 4; i++) yield* handle.tick
      element.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowLeft", bubbles: true }))
      present(handle)
      check(x === 152 && red(x) && !red(160), "movement and clearing")
      check(marker === first && batch === buffer, "object and buffer reuse")

      scale = .5
      present(handle)
      check(canvas.width === 160 && canvas.height === 90, "dynamic pixel ratio")
      const scaled = new Uint8Array(4)
      gl.readPixels(x / 2, 45, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, scaled)
      check(scaled[0]! > 230 && scaled[1]! < 20 && scaled[2]! < 20, "logical position after scaling")
      scale = 1
      present(handle)
      check(Number(canvas.width) === 320 && red(x), "restored resolution")
      for (let i = 0; i < cycles; i++) {
        const ext = gl.getExtension("WEBGL_lose_context")!
        const previous: typeof marker = marker
        const before = presentations
        const tick = handle.page.tick
        const lost = event(canvas, "webglcontextlost")
        ext.loseContext()
        yield* Effect.promise(() => lost.then(() => wait(80)))
        yield* handle.tick
        present(handle)
        check(gl.isContextLost() && presentations === before, "present while lost")
        check(handle.page.tick === tick + 1, "clock stopped during context loss")
        const restored = event(canvas, "webglcontextrestored")
        ext.restoreContext()
        yield* Effect.promise(() => restored.then(() => wait(80)))
        present(handle)
        check(gl.drawingBufferWidth === 320, "restored size")
        check(marker !== previous && red(x) && !red(160) && gl.getError() === 0, "restoration " + i)
      }
      yield* Effect.addFinalizer(() => Effect.sync(() => check(!gl.isContextLost(), "a stopped renderer lost its context")))
      return x
    }))
    if (name === "Three") {
      check(disposed === cycles + 1, "mesh retirement")
      check(device?.info.memory.geometries === 0, "remaining geometries " + device?.info.memory.geometries)
    } else {
      check(marker instanceof P.Container && marker.destroyed, "stage retirement")
    }
    yield* Effect.scoped(Effect.gen(function*() {
      const before = presentations
      const element = yield* stage
      yield* presentUntil(yield* mount(element), () => presentations > before)
      check(element.querySelector("canvas")!.getContext("webgl2")!.getError() === 0, "second mount")
    }))
    geometry.dispose()
    material.dispose()
    yield* Effect.scoped(Effect.gen(function*() {
      const element = yield* stage
      if (name === "Pixi") {
        let top: P.Container | undefined, nodes: readonly Pixi.Node[] = []
        let h: Pick<Pixi.Draw, "container" | "circle"> | undefined
        class Shapes extends Node.Service<Shapes>()("Shapes", {
          make: () => Pixi.paint(draw => { h = draw; return nodes })
        }) {}
        const { layer } = Pixi.configure({ beforeRender(stage) { top = stage } })
        const handle = yield* Effect.provide(Browser.attach(Browser.surface(Shapes, { size }), element), layer)
        yield* presentUntil(handle, () => h !== undefined)
        yield* checkKeys(handle, (...next: Pixi.Node[]) => { nodes = next },
          h!.container("a"), h!.container("b"), h!.circle("a", { radius: 4, fill: 0xff0000 }),
          () => top?.children[0]?.children ?? [])
      } else {
        let top: T.Object3D | undefined, nodes: readonly Three.Node[] = []
        let h: Pick<Three.Draw, "group" | "box"> | undefined
        class Shapes extends Node.Service<Shapes>()("Shapes", {
          make: () => Three.paint(draw => { h = draw; return nodes })
        }) {}
        const { layer } = Three.configure({ beforeRender(scene) { top = scene } })
        const handle = yield* Effect.provide(Browser.attach(Browser.surface(Shapes, { size }), element), layer)
        yield* presentUntil(handle, () => h !== undefined)
        yield* checkKeys(handle, (...next: Three.Node[]) => { nodes = next },
          h!.group("a"), h!.group("b"), h!.box("a"), () => top?.children[0]?.children ?? [])
      }
    }))
    return { x: reached, cycles }
  }).pipe(Effect.provide(services), Effect.timeout("20 seconds"))
}
