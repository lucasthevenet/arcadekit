import { Particles } from "arcadekit/particles"
import { Effect } from "effect"
import type { Gpu, Surface } from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Vgpu } from "@arcadekit/vgpu"
import { Asset } from "arcadekit/assets"
import { BrowserHost } from "arcadekit/browser"
import { Art } from "../examples/assets.ts"
import { Rink } from "../examples/rink.ts"

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

const backdrop = prepareShader(`
  @group(0) @binding(0) var<uniform> color: vec4f;
  @fragment fn fs_main() -> @location(0) vec4f { return color; }
`)

const flag = {
  shader: prepareShader(`
    @group(0) @binding(0) var<uniform> color: vec4f;
    @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      let vertices = array<vec2f, 3>(vec2f(0.5, 0), vec2f(0.75, 0.5), vec2f(1, 0));
      return vec4f(vertices[i], 0, 1);
    }
    @fragment fn fs_main() -> @location(0) vec4f { return color; }
  `)
}

export async function run() {
  const canvas = document.body.appendChild(document.createElement("canvas"))
  const errors: string[] = []
  let gpu: Gpu
  let surface: Surface
  const seen = new Set<Gpu>()
  let scale = 1
  const screen = Vgpu.configure({
    resolution: () => scale,
    pixelRatio: 2,
    scaleMode: "nearest",
    onError(error) { errors.push(error.message) },
    beforeRender(ctx, target) {
      gpu = ctx
      surface = target
      if (seen.has(gpu)) return
      seen.add(gpu)
      gpu.gpu.addEventListener("uncapturederror", e => errors.push(e.error.message))
    }
  }).scene(Rink).make({
    size: [320, 180],
    view: (h, f) => h.circle("skater", { x: f.model.x, y: 90, radius: 8, fill: 0xffffff })
  })
  const dust = Particles.make({ capacity: 3, lifetime: [8, 10], speed: [0, 0], direction: 0, spread: 0,
    size: [6, 6], colors: [0xffff00] })
  dust.burst({ x: 43, y: 45 }, 1)
  const h = screen.adapter.draw
  const cycles = 5
  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const device = yield* screen.adapter.open(canvas, [64, 64], 0)
    const car = yield* Asset.acquire(Art.car)
    function paint(x: number, count: number) {
      device.present([{ id: 1, nodes: [
        h.rect("behind", { x: 0, y: 0, width: 64, height: 64, fill: 0xffffff }),
        h.effect("sky", backdrop, { color: [0, 0, 1, 1] }),
        h.circle("marker", { x, y: 24, radius: 4, fill: 0xff0000 }),
        h.sprite("car", car, { x: 8, y: 36, width: 24, height: 16 }),
        h.batch("dust", null, dust.count, dust.write),
        h.batch("runners", null, count, (out, i) => {
          out.x = i % 60
          out.y = 6
          out.width = 1
          out.height = 4
          out.tint = 0x00ff00
        })
      ] }, { id: 2, nodes: [
        h.draw("sky", flag, { color: [1, Number(count > 2), 1, 1] })
      ] }], 2, 0)
      const width = canvas.width
      const pixels = surface.color.read({ mipLevel: 0, region: "all" })
      return Effect.promise(async () => {
        const data = await pixels
        await gpu.settled()
        check(!errors.length, errors.join("\n"))
        return (px: number, py: number) => {
          const offset = (py * 2 * width + px * 2) * 4
          return (data[offset]! << 16) | (data[offset + 1]! << 8) | data[offset + 2]!
        }
      })
    }
    const first = yield* paint(24, 2)
    check(first(24, 24) === 0xff0000 && first(0, 0) === 0x0000ff, "shape and shader order")
    check(first(43, 45) === 0xffff00, "particle writer")
    check(first(20, 44) !== 0x0000ff, "bitmap upload")
    check(first(56, 26) === 0xff00ff, "custom draw in a second scene with the same key")
    check(first(1, 8) === 0x00ff00 && first(3, 8) === 0x0000ff, "instance count")
    device.resize([72, 60])
    const moved = yield* paint(38, 128)
    check(canvas.width === 144 && canvas.height === 120, "physical resize")
    check(moved(38, 24) === 0xff0000 && moved(24, 24) === 0x0000ff, "movement and clearing")
    check(moved(59, 8) === 0x00ff00, "batch growth")
    check(moved(63, 24) === 0xffffff, "updated shader uniforms")

    scale = .5
    yield* paint(38, 8)
    check(Number(canvas.width) === 72 && Number(canvas.height) === 60, "dynamic pixel ratio")
    scale = 1
    for (let i = 0; i < cycles; i++) {
      const previous = gpu!
      const old = surface!
      previous.gpu.destroy()
      yield* Effect.promise(() => previous.lost)
      device.resize([80 + i, 64])
      for (let j = 0; j < 100 && gpu! === previous; j++) {
        yield* Effect.sleep("10 millis")
        device.present([], 1, 0)
      }
      check(previous.disposed && old.disposed && gpu! !== previous, "device replacement")
      check(canvas.width === (80 + i) * 2, "resize during recovery")
      const restored = yield* paint(38, 1)
      check(restored(38, 24) === 0xff0000 && restored(20, 44) === first(20, 44), "restored scene")
    }
  })).pipe(Effect.provide(Asset.layer()), Effect.timeout("15 seconds")))
  check(gpu!.disposed && surface!.disposed, "scoped release")

  await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const handle = yield* BrowserHost.mountEffect(screen, {}, canvas)
    check(canvas.width === 640 && canvas.height === 360, "host remount")
    yield* Effect.promise(() => gpu.settled())
    yield* handle.stop
  })))
  check(gpu!.disposed && surface!.disposed && !canvas.hasAttribute("tabindex"), "host cleanup")
  check(!errors.length, errors.join("\n"))
  return { cycles, devices: seen.size, errors }
}
