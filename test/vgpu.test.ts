import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { createMockAdapter, getMockGPUDeviceInstrumentation, type Gpu, type Surface } from "vgpu/mock"
import { Renderer } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { Rink } from "../examples/rink/rink.ts"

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
  const builder = Vgpu.configure({
    init: { adapter: createMockAdapter() },
    beforeRender(gpu, next) { context = gpu; surface = next }
  })
  const { adapter } = builder.scene(Rink).make({ size: [32, 24], view: () => [] })
  return {
    canvas: canvas as unknown as HTMLCanvasElement,
    get gpu() { return context },
    get surface() { return surface },
    get configured() { return !!target },
    adapter
  }
}

it.live("vgpu batches use one stable instance buffer across panels, resize and reordering", () => Effect.gen(function*() {
  const s = setup()
  yield* Effect.scoped(Effect.gen(function*() {
    const device = yield* s.adapter.open(s.canvas, [32, 24], 0)
    const h = s.adapter.draw
    const a = h.circle("shared", { x: 4, y: 8, radius: 4, fill: 0xdddddd })
    let writes = 0
    const b = h.batch("shared", null, 30, (out, i) => {
      assert.equal(out.alpha, 1)
      out.x = i
      out.alpha = 0.5
      writes++
    })
    device.present([{ id: 1, nodes: [a] }, { id: 2, nodes: [b] }], 2, 0)
    assert.ok(s.configured)
    const info = getMockGPUDeviceInstrumentation(s.gpu.gpu)
    const buffers = () => info.createBufferDescriptors.filter(desc => desc.usage & 32).length
    assert.equal(buffers(), 1)
    assert.equal(info.calls.createRenderPipeline, 1)
    device.resize([64, 32])
    assert.deepEqual(s.surface.size, [64, 32])
    device.present([{ id: 2, nodes: [b] }, { id: 1, nodes: [a] }], 1, 20)
    assert.equal(writes, 60)
    assert.equal(buffers(), 1)
    assert.equal(info.calls.createRenderPipeline, 1)
    assert.throws(() => h.batch("bad", null, -1, () => {}), RangeError)
    assert.throws(() => device.present([{ id: 1, nodes: [a, a] }], 1, 30), /Duplicate render key/)
    device.present([], 1, 40)
  }))
  assert.ok(s.surface.disposed && s.gpu.disposed && !s.configured)
}))

it.live("vgpu rejects unsupported surfaces and unavailable adapters as typed startup errors", () => Effect.gen(function*() {
  const s = setup()
  const unavailable = Vgpu.configure({ init: { adapter: {
    requestDevice: async () => { throw new Error("unavailable") }
  } } }).scene(Rink).make({ size: [32, 24], view: () => [] })
  for (const open of [
    s.adapter.open(s.canvas, [32, 24], 100),
    s.adapter.open(s.canvas, [9000, 24], 0),
    unavailable.adapter.open(s.canvas, [32, 24], 0)
  ]) {
    const error = yield* Effect.flip(Effect.scoped(open))
    assert.ok(error instanceof Renderer.Unavailable)
    assert.equal(error.backend, "vgpu")
    assert.equal(s.configured, false)
  }
}))
