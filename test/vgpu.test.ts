import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, type Scope } from "effect"
import { createMockAdapter, getMockGPUDeviceInstrumentation, type Gpu, type Surface } from "vgpu/mock"
import { Renderer } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { RinkLogic } from "./fixtures/rink/rink.ts"

/** The surface half of a painted view, which only a host calls. A mock canvas and adapter stand in for the page here. */
interface Surfaced {
  readonly open: (canvas: HTMLCanvasElement) => Effect.Effect<
    {
      readonly present: (nodes: readonly Vgpu.Node[], id: number, behind: number, time: number) => void
      readonly resize: (size: Size, ratio: number) => void
    },
    unknown, Scope.Scope
  >
}
type Size = readonly [number, number]
const paint = (settings: Vgpu.Settings, size: Size = [32, 24], crossfadeMs = 0) =>
  Vgpu.configure(settings).scene(RinkLogic).make({ size, crossfadeMs, view: () => [] }) as unknown as Surfaced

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
    const device = yield* paint(s.settings).open(s.canvas)
    const h = Vgpu.scene(RinkLogic).make({ size: [32, 24], view: () => [] }).draw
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
    const device = yield* paint(s.settings).open(s.canvas)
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
    const error = yield* Effect.flip(Effect.scoped(view.open(s.canvas)))
    assert.ok(error instanceof Renderer.Unavailable)
    assert.equal(error.backend, "vgpu")
    assert.equal(s.configured, false)
  }
}))
