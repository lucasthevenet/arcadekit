/** `gpuCost` of a surface: the time a real device needs for a draw. A shader that repeats its work makes one slow on purpose. */
import { expect, it, vi } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as P from "pixi.js"
import * as T from "three"
import { Node } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"
import { Quality } from "arcadekit/quality"
import { Gpu } from "@arcadekit/gpu"
import { Pixi } from "@arcadekit/pixi"
import { Three } from "@arcadekit/three"
import { present, presentUntil, services, stage } from "../../packages/arcadekit/test/surfaces.ts"
import { drag, offer } from "../../packages/arcadekit/test/browser/cards.ts"
import { guard } from "../../packages/arcadekit/test/browser/guard.ts"
import { devices } from "../../packages/gpu/test/browser/gpu-pictures.ts"

guard()

const size = [256, 256] as const
const cheap = 1, slow = 400

interface Reading {
  readonly cost: number
  readonly gpuCost: number | undefined
}
interface Work {
  loops: number
  readonly readings: Reading[]
  readonly read: (h: Reading) => void
}
function working(loops = cheap): Work {
  const readings: Reading[] = []
  return { loops, readings, read: ({ cost, gpuCost }) => { readings.push({ cost, gpuCost }) } }
}

const kitchen = Gpu.given({ loops: "u32", draw: "f32" })
const burn = Gpu.paint({ name: "burn", color: ({ uv }) => Gpu.wgsl`
  var x = ${uv}.x + ${kitchen.draw};
  for (var i = 0u; i < ${kitchen.loops}; i++) { x = fract(sin(x) * 43758.5453 + 0.1); }
  return vec4f(x, 0., 0., 1.);` })
const stove = Gpu.picture({ given: kitchen, sees: {}, show: burn })
const repeated = `
  float x = gl_FragCoord.x;
  for (int i = 0; i < loops; i++) x = fract(sin(x) * 43758.5453 + 0.1);
`

const { onSubmittedWorkDone } = GPUQueue.prototype
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function webgpu(settings: Gpu.Settings = {}) {
  const opened = devices(), renderer = Gpu.configure({ ...settings, pixelRatio: 1 })
  let draws = 0
  /** A page with a canvas for each of these. They share a device. */
  const show = (picture: typeof stove, element: Element, works: readonly Work[]) => Effect.gen(function*() {
    const loaded = yield* renderer.load(picture)
    class Stove extends Node.Service<Stove>()("Stove", {
      make: ({ work }: { readonly work: Work }) => Gpu.show(loaded, {
        loops: Effect.map(Browser.screen, screen => (work.read(screen), work.loops)),
        // A picture in which nothing has changed is not painted again.
        draw: Effect.sync(() => ++draws % 1024 / 1024)
      })
    }) {}
    const StoveView = Browser.surface(Stove, { size })
    class Kitchen extends Node.Service<Kitchen>()("Kitchen", {
      make: () => Effect.forEach(works, (work, i) => Stove.add(`Stove${i}`, { work }), { discard: true })
    }) {}
    const page = Browser.node(Kitchen, h => h.main(...h.nodes(StoveView)))
    return yield* Effect.provide(Browser.attach(page, element), renderer.layer)
  })
  return {
    opened, show,
    attach: (work: Work, element: Element, ...more: readonly Work[]) => show(stove, element, [work, ...more]),
    done: () => onSubmittedWorkDone.call(opened.at(-1)!.queue),
    async lose() {
      const lost = opened.at(-1)!
      lost.destroy()
      await lost.lost
    },
    restore: async () => {}
  }
}

const context = () => document.querySelector("canvas")!.getContext("webgl2")!
let taken: WEBGL_lose_context | null
const happens = (name: string) =>
  new Promise(resolve => document.querySelector("canvas")!.addEventListener(name, resolve, { once: true }))
const webgl = {
  async done() {
    const gl = context(), fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!
    gl.flush()
    // Reading a pixel would wait too, but it holds the page up, and then the page hears of everything at once.
    while (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED) await pause(0)
  },
  async lose() {
    const lost = happens("webglcontextlost")
    taken = context().getExtension("WEBGL_lose_context")
    taken!.loseContext()
    await lost
    // The browser gives it back only after this event is over.
    await pause(0)
  },
  async restore() {
    const restored = happens("webglcontextrestored")
    taken!.restoreContext()
    await restored
  }
}

/** Only with CARD=real. Such a card is never asked for timestamps. */
const apple = (await navigator.gpu.requestAdapter())?.info.vendor === "apple"
const webgpuCards = [
  ...(apple ? [] : [{
    name: "Gpu with timestamps",
    open() {
      // The other way to measure never answers here, so every number below is one of the card's own.
      vi.spyOn(GPUQueue.prototype, "onSubmittedWorkDone").mockReturnValue(new Promise(() => {}))
      return webgpu()
    }
  }]),
  {
    name: "Gpu without timestamps",
    open() {
      offer("middle")
      return webgpu()
    }
  }
] as const
/** As in Safari, in Firefox and on phones. */
function untimed() {
  const { getExtension } = WebGL2RenderingContext.prototype
  vi.spyOn(WebGL2RenderingContext.prototype, "getExtension").mockImplementation(
    function(this: WebGL2RenderingContext, name: string) {
      return name === "EXT_disjoint_timer_query_webgl2" ? null : Reflect.apply(getExtension, this, [name])
    }
  )
}
const renderers = [
  {
    name: "Three",
    open: () => ({
      ...webgl,
      attach(work: Work, element: Element) {
        const plane = new T.PlaneGeometry()
        const material = new T.ShaderMaterial({
          uniforms: { loops: { value: cheap } },
          vertexShader: "void main() { gl_Position = vec4(2.0 * position.xy, 0.0, 1.0); }",
          fragmentShader: `uniform int loops; void main() { ${repeated} gl_FragColor = vec4(x, 0.0, 0.0, 1.0); }`
        })
        class Stove extends Node.Service<Stove>()("Stove", {
          make: () => Three.paint(Effect.fnUntraced(function*(h) {
            work.read(yield* Browser.screen)
            material.uniforms["loops"]!.value = work.loops
            return h.mesh("burn", plane, material)
          }))
        }) {}
        return Effect.provide(Browser.attach(Browser.surface(Stove, { size }), element), Three.layer)
      }
    })
  },
  {
    name: "Pixi",
    open: () => ({
      ...webgl,
      attach(work: Work, element: Element) {
        const filter = P.Filter.from({
          gl: {
            vertex: P.defaultFilterVert,
            fragment: `#version 300 es
              out vec4 color;
              uniform int loops;
              void main() { ${repeated} color = vec4(x, 0.0, 0.0, 1.0); }
            `
          },
          resources: { burn: { loops: { value: cheap, type: "i32" } } }
        })
        const { layer } = Pixi.configure({ beforeRender(stage) { stage.filters = [filter] } })
        class Stove extends Node.Service<Stove>()("Stove", {
          make: () => Pixi.paint(Effect.fnUntraced(function*(h) {
            work.read(yield* Browser.screen)
            filter.resources["burn"].uniforms.loops = work.loops
            return h.rect("all", { x: 0, y: 0, width: size[0], height: size[1], fill: 0xffffff })
          }))
        }) {}
        return Effect.provide(Browser.attach(Browser.surface(Stove, { size }), element), layer)
      }
    })
  }
] as const
const cards = [
  ...webgpuCards, ...renderers,
  ...renderers.map(({ name, open }) => ({ name: `${name} without a timer`, open: () => { untimed(); return open() } }))
]

const median = (values: readonly number[]) => values.toSorted((a, b) => a - b)[values.length >> 1]!

/** `wall` is how long a whole draw took from the outside, until the card was done with every surface. */
const medians = <E, PR>(handle: Browser.Handle<E, PR>, done: () => Promise<unknown>, ...works: readonly Work[]) =>
  Effect.gen(function*() {
    /** The first draws still report an earlier one. */
    const stale = 2, kept = 5
    const walls: number[] = []
    for (const { readings } of works) readings.length = 0
    for (let i = 0; i < stale + kept; i++) {
      const started = performance.now()
      present(handle)
      yield* Effect.promise(done)
      walls.push(performance.now() - started)
      yield* Effect.sleep("8 millis")
    }
    return works.map(({ readings }) => {
      const read = readings.slice(stale)
      expect(read.length).toBe(kept)
      return {
        wall: median(walls.slice(stale)),
        cost: median(read.map(it => it.cost)), gpuCost: median(read.map(it => it.gpuCost ?? NaN))
      }
    })
  })

/** Give the shader more to do until a draw takes long on the card at hand. */
const slowDown = <E, PR>(handle: Browser.Handle<E, PR>, done: () => Promise<unknown>, work: Work) => Effect.gen(function*() {
  for (let took = 0; took < 40; ) {
    work.loops *= 4
    const started = performance.now()
    present(handle)
    yield* Effect.promise(done)
    took = performance.now() - started
  }
})

it.live.each(cards)("$name reads a high gpuCost for a slow shader, while cost stays small", ({ open }) =>
  Effect.gen(function*() {
    const { attach, done } = open()
    const work = working()
    const handle = yield* attach(work, yield* stage)
    work.readings.length = 0
    yield* presentUntil(handle, () => work.readings.length > 0)
    expect(work.readings).toEqual([{ cost: 0, gpuCost: undefined }])
    // The device of a surface opens after its nodes are read for the first time.
    yield* presentUntil(handle, () => work.readings.at(-1)!.gpuCost !== undefined)
    const [quick] = yield* medians(handle, done, work)
    work.loops = slow
    yield* slowDown(handle, done, work)
    const [long] = yield* medians(handle, done, work)
    expect(quick!.gpuCost).toBeGreaterThan(0)
    expect(long!.gpuCost).toBeGreaterThan(3 * quick!.gpuCost)
    expect(long!.gpuCost).toBeGreaterThan(3 * long!.cost)
    expect(long!.gpuCost).toBeLessThan(2 * long!.wall)
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a WebGL surface without a timer shares the time between draws that wait for each other", () => Effect.gen(function*() {
  untimed()
  const { attach, done } = renderers[0].open(), work = working()
  const handle = yield* attach(work, yield* stage)
  yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  yield* Effect.promise(done)
  work.loops = slow
  yield* slowDown(handle, done, work)
  const started = performance.now()
  for (let i = 0; i < 6; i++) present(handle)
  yield* Effect.promise(done)
  const wall = performance.now() - started
  yield* Effect.sleep("50 millis")
  present(handle)
  expect(work.readings.at(-1)!.gpuCost).toBeGreaterThan(wall / 20)
  expect(work.readings.at(-1)!.gpuCost).toBeLessThan(wall / 2)
}).pipe(Effect.scoped, Effect.provide(services)))

/** A surface without a timer whose card is done with a draw when the test says so. */
const signalled = Effect.gen(function*() {
  untimed()
  const { attach, done } = renderers[0].open(), work = working()
  const handle = yield* attach(work, yield* stage)
  yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  yield* Effect.promise(done)
  yield* Effect.sleep("30 millis")
  const fences: WebGLSync[] = []
  let passed = 0, seen = 0
  let looks: number[] = []
  const { fenceSync, deleteSync } = WebGL2RenderingContext.prototype
  vi.spyOn(WebGL2RenderingContext.prototype, "fenceSync").mockImplementation(
    function(this: WebGL2RenderingContext, condition: number, flags: number) {
      const fence: WebGLSync | null = Reflect.apply(fenceSync, this, [condition, flags])
      if (fence) fences.push(fence)
      return fence
    }
  )
  vi.spyOn(WebGL2RenderingContext.prototype, "deleteSync").mockImplementation(
    function(this: WebGL2RenderingContext, fence: WebGLSync | null) {
      seen++
      Reflect.apply(deleteSync, this, [fence])
    }
  )
  vi.spyOn(WebGL2RenderingContext.prototype, "getSyncParameter").mockImplementation(
    function(this: WebGL2RenderingContext, fence: WebGLSync) {
      if (fences.indexOf(fence) < passed) return this.SIGNALED
      // A look ends at the first draw that is not done. The next one sees more.
      passed += looks.shift() ?? 0
      return this.UNSIGNALED
    }
  )
  return {
    draw: () => present(handle),
    /** Let the card be done with this many more draws in each of the next looks, and wait until they were seen. */
    pass: (...counts: readonly number[]) => Effect.gen(function*() {
      const all = seen + counts.reduce((sum, count) => sum + count, 0)
      looks = [...counts]
      while (seen < all) yield* Effect.sleep("1 millis")
    }),
    /** What a node reads now. It reads it for one more draw. */
    read() {
      present(handle)
      return work.readings.at(-1)!.gpuCost!
    }
  }
})

it.live.each([{ looks: [6] }, { looks: [5, 1] }, { looks: [1, 1] }, { looks: [3, 1, 1, 1] }])(
  "a WebGL surface without a timer shares the time between draws that it sees done in looks of $looks",
  ({ looks }) => Effect.gen(function*() {
    const { draw, pass, read } = yield* signalled
    const draws = looks.reduce((sum, count) => sum + count, 0), held = 240
    const started = performance.now()
    for (let i = 0; i < draws; i++) draw()
    yield* Effect.sleep(held)
    yield* pass(...looks)
    const wall = performance.now() - started
    const cost = read()
    expect(cost).toBeGreaterThan(held / draws / 2)
    expect(cost).toBeLessThan(2 * wall / draws)
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a WebGL surface without a timer does not charge a draw for the time before it", () => Effect.gen(function*() {
  const { draw, pass, read } = yield* signalled
  const held = 300
  draw()
  yield* Effect.sleep(held)
  // The page has not seen yet that the first draw is done, so the second one seems to wait for it.
  draw()
  yield* pass(1, 1)
  expect(read()).toBeLessThan(held / 2)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a WebGL surface without a timer hears of a slow draw while the card never rests", () => Effect.gen(function*() {
  const { draw, pass, read } = yield* signalled
  const slowly = 100
  draw()
  for (let i = 0; i < 40; i++) {
    draw()
    yield* pass(1)
  }
  for (let i = 0; i < 4; i++) {
    draw()
    yield* Effect.sleep(slowly)
    yield* pass(1)
  }
  expect(read()).toBeGreaterThan(slowly / 2)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a WebGL surface without a timer stops asking about its draws when it loses the context", () => Effect.gen(function*() {
  untimed()
  const { attach, lose, restore } = renderers[0].open(), work = working()
  const handle = yield* attach(work, yield* stage)
  yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  // The card is never done with the next draw.
  const asked = vi.spyOn(WebGL2RenderingContext.prototype, "getSyncParameter").mockReturnValue(null)
  present(handle)
  yield* Effect.sleep("30 millis")
  expect(asked).toHaveBeenCalled()
  yield* Effect.promise(lose)
  yield* Effect.promise(restore)
  asked.mockClear()
  yield* Effect.sleep("30 millis")
  expect(asked).not.toHaveBeenCalled()
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([
  ...(apple ? [] : [{ card: "a card that keeps its passes in order", vendor: undefined }]),
  { card: "an Apple card", vendor: "apple" }
])("Gpu has the rows that a shader makes in gpuCost on $card", ({ vendor }) => Effect.gen(function*() {
  if (vendor) vi.spyOn(GPUAdapterInfo.prototype, "vendor", "get").mockReturnValue(vendor)
  const stamps = vi.spyOn(GPUDevice.prototype, "createQuerySet")
  const { show, done } = webgpu()
  const cells = Gpu.rows({
    name: "cells", many: 4096, fields: { x: "f32" }, make: ({ index, row }) => Gpu.wgsl`
      var x = f32(${index}) + ${kitchen.draw};
      for (var i = 0u; i < ${kitchen.loops}; i++) { x = fract(sin(x) * 43758.5453 + 0.1); }
      ${row.x} = x;
      return true;`
  })
  const one = Gpu.paint({ name: "one", color: () => Gpu.wgsl`vec4f(${cells.read.x}(0u))` })
  const work = working()
  const handle = yield* show(Gpu.picture({ given: kitchen, sees: {}, show: one }), yield* stage, [work])
  yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  const [quick] = yield* medians(handle, done, work)
  work.loops = 1500
  yield* slowDown(handle, done, work)
  const [long] = yield* medians(handle, done, work)
  expect(long!.gpuCost).toBeGreaterThan(3 * quick!.gpuCost)
  // SwiftShader keeps them in order, so only this tells whether the renderer knows the other kind.
  expect(stamps.mock.calls.length > 0).toBe(!vendor)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(webgpuCards)(
  "$name does not charge a surface for the slow one before it on the same device", ({ open }) =>
    Effect.gen(function*() {
      const { attach, done, opened } = open()
      const works = [working(slow), working()] as const
      const handle = yield* attach(works[0], yield* stage, works[1])
      yield* presentUntil(handle, () => works.every(({ readings }) => readings.at(-1)?.gpuCost !== undefined))
      const [, after] = yield* medians(handle, done, ...works)
      expect(opened).toHaveLength(1)
      expect(after!.gpuCost).toBeGreaterThan(0)
      expect(after!.gpuCost).toBeLessThan(after!.wall / 3)
    }).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu skips a timestamp that runs backwards, and asks the queue once the card writes none", () => Effect.gen(function*() {
  const nanoseconds = [[2_000_000n, 5_000_000n], [6_000_000n, 1_000_000n], [0n, 7_000_000n]], { getMappedRange } = GPUBuffer.prototype
  const { attach, done } = webgpu(), work = working()
  vi.spyOn(GPUBuffer.prototype, "getMappedRange").mockImplementation(function(this: GPUBuffer, ...part) {
    const stamps = Reflect.apply(getMappedRange, this, part)
    if (this.size === 16 && this.mapState === "mapped" && nanoseconds.length) new BigUint64Array(stamps).set(nanoseconds.shift()!)
    return stamps
  })
  const handle = yield* attach(work, yield* stage)
  yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  expect(work.readings.at(-1)!.gpuCost).toBe(3)
  while (nanoseconds.length) {
    expect(work.readings.at(-1)!.gpuCost).toBe(3)
    present(handle)
    yield* Effect.promise(done)
    yield* Effect.sleep("8 millis")
  }
  const asked = vi.spyOn(GPUQueue.prototype, "onSubmittedWorkDone")
  yield* presentUntil(handle, () => work.readings.at(-1)!.gpuCost !== 3)
  expect(asked).toHaveBeenCalled()
  expect(work.readings.at(-1)!.gpuCost).toBeGreaterThan(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([
  { level: "strong", lowest: 1 }, { level: "middle", lowest: 0.5 }, { level: "weak", lowest: 0.25 }
] as const)("a node that feeds the larger cost to adaptive quality draws at $lowest of its size on a $level card", ({ level, lowest }) =>
  Effect.gen(function*() {
    const options: Quality.Options = { budgetMs: 40, window: 8, scales: [0.25, 0.5, 1] }
    const quality = Quality.adaptive(options), processorOnly = Quality.adaptive(options)
    offer(level)
    const done = drag(level, () => { const { width, height } = document.querySelector("canvas")!; return width * height })
    const { attach } = webgpu({ resolution: quality.resolution })
    const sampled: number[] = [], { read, ...work } = working()
    const handle = yield* attach({
      ...work,
      read(screen) {
        read(screen)
        const cost = Math.max(screen.cost, screen.gpuCost ?? 0)
        sampled.push(cost)
        quality.sample(cost)
        processorOnly.sample(screen.cost)
      }
    }, yield* stage)
    work.readings.length = sampled.length = 0
    yield* presentUntil(handle, () => work.readings.length > 0)
    expect(sampled).toEqual([0])
    // The canvas comes with the device, after the first frame.
    yield* presentUntil(handle, () => work.readings.at(-1)!.gpuCost !== undefined)
    const canvas = document.querySelector("canvas")!, widths: number[] = []
    // Enough for a decision at each scale. After that it tries a higher one again.
    for (let frame = 0; frame < 3 * options.window!; frame++) {
      sampled.length = 0
      // A tick alone draws nothing, so it hands the controller no number.
      yield* handle.tick
      expect(sampled).toEqual([])
      present(handle)
      widths.push(canvas.width)
      yield* Effect.promise(done)
      yield* Effect.sleep("8 millis")
    }
    expect(widths[0]).toBe(256)
    expect(Math.min(...widths)).toBe(256 * lowest)
    expect(processorOnly.resolution()).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a draw too short for the clock of the card still counts, and one without a number stays undefined", () =>
  Effect.gen(function*() {
    let answer: number | undefined
    const work = working()
    const clock = Layer.effect(Draw2D.Renderer2D, Effect.map(Draw2D.Renderer2D, one => ({
      ...one, open: () => Effect.succeed({ present() {}, gpuCost: () => answer })
    }))).pipe(Layer.provide(Canvas.layer))
    class Timed extends Node.Service<Timed>()("Timed", {
      make: () => Draw2D.Rect.add("All", {
        x: Effect.map(Browser.screen, screen => (work.read(screen), 0)), y: 0, width: 8, height: 8, fill: "white"
      })
    }) {}
    const handle = yield* Effect.provide(Browser.attach(Browser.surface(Timed, { size }), yield* stage), clock)
    const read = (next: number | undefined) => {
      answer = next
      present(handle)
      return work.readings.at(-1)!.gpuCost
    }
    // Its device is open once a node reads what that says.
    answer = 1
    yield* presentUntil(handle, () => work.readings.at(-1)?.gpuCost === 1)
    expect(read(undefined)).toBeUndefined()
    expect(read(12)).toBe(12)
    expect(read(0)).toBeGreaterThan(0)
    expect(read(0)).toBeLessThan(0.1)
    expect(read(undefined)).toBeUndefined()
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live.each([
  {
    name: "a 2D canvas",
    open(work: Work, element: Element) {
      class Plate extends Node.Service<Plate>()("Plate", {
        make: () => Canvas.paint(Effect.fnUntraced(function*(h) {
          work.read(yield* Browser.screen)
          return h.rect("all", { x: 0, y: 0, width: 8, height: 8, fill: "#ffffff" })
        }))
      }) {}
      return Effect.provide(Browser.attach(Browser.surface(Plate, { size }), element), Canvas.layer)
    }
  }
])("gpuCost is undefined on $name", ({ open }) => Effect.gen(function*() {
  const work = working()
  const handle = yield* open(work, yield* stage)
  work.readings.length = 0
  yield* presentUntil(handle, () => work.readings.length >= 8)
  expect(work.readings.every(({ gpuCost }) => gpuCost === undefined)).toBe(true)
  expect(work.readings.at(-1)!.cost).toBeGreaterThan(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("a WebGL surface leaves a timer alone that the game has started", () => Effect.gen(function*() {
  const { attach, done } = renderers[0].open()
  const work = working()
  const handle = yield* attach(work, yield* stage)
  const measured = presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
  yield* measured
  // The last result is in after this, so the surface would time the next draw.
  yield* Effect.promise(done)
  yield* Effect.sleep("50 millis")
  const gl = context()
  const { TIME_ELAPSED_EXT } = gl.getExtension("EXT_disjoint_timer_query_webgl2")
  const mine = gl.createQuery()
  gl.beginQuery(TIME_ELAPSED_EXT, mine)
  present(handle)
  expect(gl.getQuery(TIME_ELAPSED_EXT, gl.CURRENT_QUERY)).toBe(mine)
  gl.endQuery(TIME_ELAPSED_EXT)
  gl.deleteQuery(mine)
  work.readings.length = 0
  yield* measured
}).pipe(Effect.scoped, Effect.provide(services)))

it.live.each(cards)("$name forgets gpuCost with a lost device, and measures again on the next one", ({ open }) =>
  Effect.gen(function*() {
    const { attach, lose, restore } = open()
    const work = working()
    const handle = yield* attach(work, yield* stage)
    work.readings.length = 0
    const measured = presentUntil(handle, () => work.readings.at(-1)?.gpuCost !== undefined)
    yield* measured
    for (let loss = 0; loss < 2; loss++) {
      yield* Effect.promise(lose)
      present(handle)
      expect(work.readings.at(-1)!.gpuCost).toBeUndefined()
      yield* Effect.promise(restore)
      present(handle)
      expect(work.readings.at(-1)!.gpuCost).toBeUndefined()
      yield* measured
    }
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("a frame that comes while a surface closes draws on no device that is gone", () => Effect.gen(function*() {
  const work = working(), element = yield* stage
  const { deleteQuery } = WebGL2RenderingContext.prototype
  let drawn: number | undefined
  yield* Effect.scoped(Effect.gen(function*() {
    const handle = yield* renderers[0].open().attach(work, element)
    yield* presentUntil(handle, () => work.readings.length >= 2)
    vi.spyOn(WebGL2RenderingContext.prototype, "deleteQuery").mockImplementation(function(this: WebGL2RenderingContext, query) {
      Reflect.apply(deleteQuery, this, [query])
      const before = work.readings.length
      present(handle)
      drawn = work.readings.length - before
    })
  }))
  expect(drawn).toBe(0)
}).pipe(Effect.provide(services)))
