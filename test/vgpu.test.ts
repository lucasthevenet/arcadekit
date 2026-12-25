import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Cause, Deferred, Effect, Exit, Scope } from "effect"
import { Device } from "vgpu/core"
import {
  createMockAdapter, getMockGPUDeviceInstrumentation, type Gpu, type InitOptions, type Surface
} from "vgpu/mock"
import { Node } from "arcadekit"
import { Renderer } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"

/** The surface half of a view, which only a page calls. A mock canvas and adapter stand in for the page here. */
interface Surfaced {
  readonly size: Size
  readonly adapter: { readonly draw: Vgpu.Draw }
  readonly open: (canvas: HTMLCanvasElement, size: Size, host: Scope.Scope) => Effect.Effect<
    {
      readonly present: (nodes: readonly Vgpu.Node[], id: number, behind: number, time: number) => void
      readonly resize: (size: Size, ratio: number) => void
      readonly gpuCost: () => number | undefined
    },
    unknown, Scope.Scope
  >
}
type Size = readonly [number, number]
/** Open the surface in the scope of the caller, on a host that closes with it. */
const open = (view: Surfaced, canvas: HTMLCanvasElement) =>
  Effect.flatMap(Effect.scope, host => view.open(canvas, view.size, host))

class Blank extends Node.Service<Blank>()("Blank", { make: () => Effect.succeed({}) }) {}
const paint = (settings: Vgpu.Settings, size: Size = [32, 24], crossfadeMs = 0) =>
  Vgpu.configure(settings).node(Blank, { size, crossfadeMs }, () => []) as unknown as Surfaced
const h = paint({}).adapter.draw

function setup() {
  let target: GPUCanvasConfiguration | undefined
  const canvas = {
    width: 1, height: 1,
    getContext(name: string) {
      assert.equal(name, "webgpu")
      return {
        configure(next: GPUCanvasConfiguration) { target = next },
        unconfigure() { target = undefined },
        getCurrentTexture() {
          assert.ok(target)
          return target.device.createTexture({
            size: [canvas.width, canvas.height], format: target.format, usage: 16
          })
        }
      }
    }
  }
  let context: Gpu
  let surface: Surface
  let resolution = 1
  const settings: Vgpu.Settings = {
    init: { adapter: createMockAdapter() },
    resolution: () => resolution,
    beforeRender(gpu, next) { context = gpu; surface = next }
  }
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    settings,
    get gpu() { return context },
    get surface() { return surface },
    get configured() { return !!target },
    scale(next: number) { resolution = next }
  }
}

it.live("vgpu batches use one stable instance buffer across frames, resolutions and reordering", () => Effect.gen(function*() {
  const s = setup()
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint(s.settings), s.canvas)
    const a = h.circle("one", { x: 4, y: 8, radius: 4, fill: 0xdddddd })
    let writes = 0
    const b = h.batch("many", null, 30, (out, i) => {
      assert.equal(out.alpha, 1)
      out.x = i
      out.alpha = 0.5
      writes++
    })
    device.present([a, b], 1, 0, 0)
    assert.ok(s.configured)
    const info = getMockGPUDeviceInstrumentation(s.gpu.gpu)
    const buffers = () => info.createBufferDescriptors.filter(desc => desc.usage & 32).length
    assert.equal(buffers(), 1)
    assert.equal(info.calls.createRenderPipeline, 1)
    s.scale(2)
    device.present([b, a], 1, 0, 20)
    assert.deepEqual(s.surface.size, [64, 48])
    assert.equal(writes, 60)
    assert.equal(buffers(), 1)
    assert.equal(info.calls.createRenderPipeline, 1)
    assert.throws(() => h.batch("bad", null, -1, () => {}), RangeError)
    assert.throws(() => device.present([a, a], 1, 0, 30), /Duplicate render key/)
    device.present([], 1, 0, 40)
  }))
  assert.ok(s.surface.disposed && s.gpu.disposed && !s.configured)
}))

it.live("vgpu follows an element past the largest texture with fewer pixels", () => Effect.gen(function*() {
  const s = setup()
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint(s.settings), s.canvas)
    const at = (size: Size, ratio: number) => {
      device.resize(size, ratio)
      device.present([], 1, 0, 0)
      return s.surface.size
    }
    assert.deepEqual(at([100.5, 50], 2), [201, 100])
    assert.deepEqual(at([5000, 2500], 2), [8192, 4096])
    assert.deepEqual(at([9000, 4500], 1), [8192, 4096])
    assert.deepEqual(at([100, 50], 2), [200, 100])
  }))
}))

it.live("vgpu rejects unsupported surfaces and unavailable adapters as typed startup errors", () => Effect.gen(function*() {
  const s = setup()
  const broken = { requestDevice: async () => { throw new Error("unavailable") } }
  for (const view of [
    paint(s.settings, [32, 24], 100), paint(s.settings, [9000, 24]), paint({ init: { adapter: broken } })
  ]) {
    const error = yield* Effect.flip(Effect.scoped(open(view, s.canvas)))
    assert.ok(error instanceof Renderer.Unavailable)
    assert.equal(error.backend, "vgpu")
    assert.equal(s.configured, false)
  }
}))

it.live("vgpu surfaces share one device, which stays until the host closes", () => Effect.gen(function*() {
  const first = setup(), second = setup()
  let requested = 0
  const adapter = createMockAdapter()
  const devices = new Set<Gpu>()
  const view = paint({
    init: { adapter: { requestDevice: options => (requested++, adapter.requestDevice(options)) } },
    beforeRender(gpu, surface) {
      devices.add(gpu)
      surface.onDestroy(() => assert.equal(gpu.disposed, false))
    }
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const host = yield* Effect.scope
    yield* Effect.scoped(Effect.gen(function*() {
      const open = [first, second].map(({ canvas }) => view.open(canvas, view.size, host))
      for (const device of yield* Effect.all(open, { concurrency: "unbounded" })) device.present([], 1, 0, 0)
      assert.ok(first.configured && second.configured)
    }))
    assert.ok(!first.configured && !second.configured)
    assert.deepEqual([...devices].map(gpu => gpu.disposed), [false])
    yield* Effect.scoped(Effect.gen(function*() {
      const device = yield* view.open(first.canvas, view.size, host)
      device.present([], 1, 0, 0)
    }))
  }))
  assert.equal(requested, 1)
  assert.deepEqual([...devices].map(gpu => gpu.disposed), [true])
}))

it.live("vgpu asks again for a device after it could not open one", () => Effect.gen(function*() {
  const s = setup()
  const adapter = createMockAdapter()
  let broken = true
  const view = paint({
    init: {
      adapter: {
        async requestDevice(options) {
          if (broken) throw new Error("unavailable")
          return adapter.requestDevice(options)
        }
      }
    }
  })
  yield* Effect.scoped(Effect.gen(function*() {
    const error = yield* Effect.flip(open(view, s.canvas))
    assert.ok(error instanceof Renderer.Unavailable)
    broken = false
    const device = yield* open(view, s.canvas)
    device.present([], 1, 0, 0)
    assert.ok(s.configured)
  }))
}))

/** An adapter whose devices a test can lose. Every device after the first waits for `next`, and fails when `next` does. */
function losable(next: Effect.Effect<void, Error>) {
  const lose: (() => void)[] = []
  const requestDevice = async () => {
    if (lose.length) await Effect.runPromise(next)
    const mock = await createMockAdapter().requestDevice()
    const lost = new Promise<GPUDeviceLostInfo>(resolve => {
      lose.push(() => resolve({ reason: "unknown", message: "" }))
    })
    return new Device(Object.assign(mock.gpu, { lost }))
  }
  return { adapter: { requestDevice }, lose: () => lose.at(-1)!() }
}

it.live("vgpu draws nothing between the loss of a device and the next one", () => Effect.gen(function*() {
  const s = setup()
  const next = yield* Deferred.make<void>()
  const { adapter, lose } = losable(Deferred.await(next))
  const made: Gpu[] = [], released: Gpu[] = []
  const thing = Vgpu.resource(gpu => (made.push(gpu), gpu), gpu => { released.push(gpu) })
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint({ ...s.settings, init: { adapter } }), s.canvas)
    const frame = () => device.present([h.frame("one", ({ use }) => { use(thing) })], 1, 0, 0)
    frame()
    const first = s.gpu
    lose()
    yield* Effect.promise(() => first.lost)
    assert.ok(first.disposed && !s.configured)
    assert.deepEqual(released, [first])
    frame()
    assert.deepEqual(made, [first])
    yield* Deferred.succeed(next, undefined)
    yield* Effect.sleep("20 millis")
    frame()
    assert.notEqual(s.gpu, first)
    assert.deepEqual(made, [first, s.gpu])
  }))
  assert.deepEqual(released, made)
}))

it.live("vgpu opens a surface at any moment around the loss of the shared device", () => Effect.gen(function*() {
  const first = setup(), second = setup()
  const { adapter, lose } = losable(Effect.void)
  const view = paint({ init: { adapter } })
  yield* Effect.scoped(Effect.gen(function*() {
    const host = yield* Effect.scope
    yield* view.open(first.canvas, view.size, host)
    const visit = Effect.scoped(Effect.gen(function*() {
      const device = yield* view.open(second.canvas, view.size, host)
      device.present([], 1, 0, 0)
      return second.configured
    }))
    for (let turns = 0; turns < 8; turns++) {
      const drawn = yield* Effect.promise(async () => {
        lose()
        for (let i = 0; i < turns; i++) await undefined
        return Effect.runPromise(visit)
      })
      assert.ok(drawn)
    }
  }))
}))

it.live("vgpu reports a device it could not replace with the next frame", () => Effect.gen(function*() {
  const s = setup()
  const { adapter, lose } = losable(Effect.fail(new Error("unplugged")))
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint({ ...s.settings, init: { adapter } }), s.canvas)
    device.present([], 1, 0, 0)
    lose()
    yield* Effect.promise(() => s.gpu.lost)
    yield* Effect.sleep("20 millis")
    assert.throws(() => device.present([], 1, 0, 0), Renderer.Unavailable)
  }))
}))

const adapterWith = (change: (gpu: GPUDevice) => void) => ({
  async requestDevice(options?: InitOptions) {
    const device = await createMockAdapter({ features: ["timestamp-query"] }).requestDevice(options)
    change(device.gpu)
    return device
  }
})

it.live("vgpu skips a timestamp that runs backwards, and asks the queue once the card writes none", () =>
  Effect.gen(function*() {
    const s = setup()
    const nanoseconds = [[2_000_000n, 5_000_000n], [6_000_000n, 1_000_000n], [0n, 7_000_000n]]
    const adapter = adapterWith(gpu => {
      const createBuffer = gpu.createBuffer.bind(gpu)
      gpu.createBuffer = options => Object.assign(createBuffer(options), {
        getMappedRange: () => new BigUint64Array(nanoseconds.shift()!).buffer
      })
    })
    const init: InitOptions = { adapter, requiredFeatures: ["timestamp-query"] }
    const device = yield* open(paint({ ...s.settings, init }), s.canvas)
    const measured = Effect.suspend(() => {
      device.present([], 1, 0, 0)
      return Effect.map(Effect.sleep("5 millis"), () => device.gpuCost())
    })
    assert.equal(device.gpuCost(), undefined)
    assert.equal(yield* measured, 3)
    assert.equal(yield* measured, 3)
    assert.equal(yield* measured, 3)
    assert.deepEqual(nanoseconds, [])
    const cost = yield* measured
    assert.ok(cost !== undefined && cost >= 0 && cost < 3)
  }).pipe(Effect.scoped))

it.live("vgpu goes on measuring after a frame it could not submit", () => Effect.gen(function*() {
  const s = setup()
  let broken = true
  let idle: Promise<undefined> = Promise.resolve(undefined)
  const adapter = adapterWith(({ queue }) => {
    queue.submit = () => {
      if (broken) throw new Error("full")
      idle = idle.then(() => Effect.runPromise(Effect.sleep("20 millis"))).then(() => undefined)
      return undefined
    }
    queue.onSubmittedWorkDone = () => idle
  })
  const device = yield* open(paint({ ...s.settings, init: { adapter } }), s.canvas)
  assert.throws(() => device.present([], 1, 0, 0), /full/)
  yield* Effect.sleep("5 millis")
  broken = false
  device.present([], 1, 0, 0)
  yield* Effect.sleep("60 millis")
  assert.ok(device.gpuCost()! > 10)
}).pipe(Effect.scoped))

it.live("vgpu gives a node what it used until the node changes, and nothing after", () => Effect.gen(function*() {
  const s = setup()
  const released: string[] = []
  const part = Vgpu.resource(() => "part", value => { released.push(value) })
  const whole = Vgpu.resource((_gpu, use) => `whole of ${use(part)}`, value => { released.push(value) })
  const broken = Vgpu.resource((_gpu, use): string => { throw new Error(`no ${use(part)}`) }, () => {})
  const once = Vgpu.resource(() => ({ dispose: () => { released.push("disposed") } }))
  const other = Vgpu.resource(() => ({ destroy: () => { released.push("destroyed") } }))
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint(s.settings), s.canvas)
    const releasedBy = (...nodes: readonly Vgpu.Node[]) => {
      released.length = 0
      device.present(nodes, 1, 0, 0)
      return [...released]
    }
    const idle = h.frame("one", () => {})
    assert.deepEqual(releasedBy(h.frame("one", ({ use }) => assert.equal(use(whole), "whole of part"))), [])
    // A new callback under the same key is the same node.
    assert.deepEqual(releasedBy(idle), [])
    assert.deepEqual(releasedBy(h.rect("one", { x: 0, y: 0, width: 1, height: 1, fill: 0 })), ["whole of part", "part"])
    assert.deepEqual(releasedBy(h.frame("one", ({ use }) => { use(whole) })), [])
    // `part` stays, because the next node uses it in the same frame.
    assert.deepEqual(releasedBy(h.frame("two", ({ use }) => { use(part) })), ["whole of part"])
    assert.deepEqual(releasedBy(), ["part"])
    assert.deepEqual(releasedBy(h.frame("one", ({ use }) => { use(once); use(other) })), [])
    assert.deepEqual(releasedBy(), ["disposed", "destroyed"])
    // A resource that cannot be made gives back what it was going to be made from.
    assert.throws(() => releasedBy(h.frame("one", ({ use }) => { use(broken) })), /no part/)
    assert.deepEqual(releasedBy(idle), ["part"])
  }))
}))

it.live("vgpu reports what a frame callback throws, and goes on with the next frame", () => Effect.gen(function*() {
  const s = setup()
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* open(paint(s.settings), s.canvas)
    const mine = new Error("mine")
    for (const node of [
      h.frame("one", () => { throw mine }), h.frame("one", ({ frame }) => { frame.submit(); throw mine })
    ]) assert.throws(() => device.present([node], 1, 0, 0), error => error === mine)
    device.present([h.frame("one", () => {})], 1, 0, 0)
  }))
}))

it.live("vgpu disposes the device although a resource throws when it is released", () => Effect.gen(function*() {
  const s = setup()
  const released: string[] = []
  const bad = Vgpu.resource(() => "bad", () => { throw new Error("stuck") })
  const good = Vgpu.resource(() => "good", value => { released.push(value) })
  const both = h.frame("one", ({ use }) => { use(bad); use(good) })
  const host = yield* Scope.make()
  const device = yield* Scope.provide(open(paint(s.settings), s.canvas), host)
  device.present([both], 1, 0, 0)
  assert.throws(() => device.present([], 1, 0, 0), /stuck/)
  assert.deepEqual(released, ["good"])
  device.present([both], 1, 0, 0)
  const exit = yield* Effect.exit(Scope.close(host, Exit.void))
  assert.deepEqual(released, ["good", "good"])
  assert.ok(s.gpu.disposed && !s.configured)
  assert.ok(Exit.isFailure(exit))
  assert.match(Cause.pretty(exit.cause), /stuck/)
}))
