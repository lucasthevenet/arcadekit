import { Particles } from "arcadekit/particles"
import { Effect } from "effect"
import type { Gpu, Surface } from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import { Vgpu } from "@arcadekit/vgpu"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Art } from "../packages/arcadekit/test/fixtures/assets/assets.ts"
import { present, presentUntil, services, stage } from "../packages/arcadekit/test/surfaces.ts"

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

/** One surface through a redraw, a new resolution, repeated device loss, a teardown and a second mount. */
export const run = Effect.gen(function*() {
  const errors: string[] = []
  let gpu: Gpu | undefined
  let surface: Surface | undefined
  const seen = new Set<Gpu>()
  let scale = 1, x = 24, count = 2
  const { layer } = Vgpu.configure({
    resolution: () => scale,
    pixelRatio: 2,
    scaleMode: "nearest",
    onError(error) { errors.push(error.message) },
    beforeRender(ctx, target) {
      gpu = ctx
      surface = target
      if (seen.has(ctx)) return
      seen.add(ctx)
      ctx.gpu.addEventListener("uncapturederror", e => errors.push(e.error.message))
    }
  })
  const dust = Particles.make({ capacity: 3, lifetime: [8, 10], speed: [0, 0], direction: 0, spread: 0,
    size: [6, 6], colors: [0xffff00] })
  dust.burst({ x: 43, y: 45 }, 1)
  class Flag extends Node.Service<Flag>()("Flag", {
    make: () => Vgpu.paint(h => h.draw("sky", flag, { color: [1, Number(count > 2), 1, 1] }))
  }) {}
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.fnUntraced(function*() {
      const car = yield* Node.load(Art.car)
      yield* Vgpu.paint(Effect.fnUntraced(function*(h) {
        const picture = (yield* car)!
        return [
          h.rect("behind", { x: 0, y: 0, width: 64, height: 64, fill: 0xffffff }),
          h.effect("sky", backdrop, { color: [0, 0, 1, 1] }),
          h.circle("marker", { x, y: 24, radius: 4, fill: 0xff0000 }),
          h.sprite("car", picture, { x: 8, y: 36, width: 24, height: 16 }),
          h.batch("dust", null, dust.count, dust.write),
          h.batch("runners", null, count, (out, i) => {
            out.x = i % 60
            out.y = 6
            out.width = 1
            out.height = 4
            out.tint = 0x00ff00
          })
        ]
      }))
      yield* Flag.add("Flag")
      return { ready: Effect.map(car, picture => picture !== undefined) }
    })
  }) {}
  /** Nothing is drawn before the picture is there, so every frame has all of the shapes. */
  const FieldView = Browser.surface(Field, { size: [64, 64], until: field => field.ready })
  const attach = (element: Element) => Effect.provide(Browser.attach(FieldView, element), layer)
  const cycles = 5
  yield* Effect.scoped(Effect.gen(function*() {
    const element = yield* stage
    const handle = yield* attach(element)
    yield* presentUntil(handle, () => seen.size === 1)
    const canvas = element.querySelector("canvas")!
    const paint = () => {
      present(handle)
      const width = canvas.width
      const pixels = surface!.color.read({ mipLevel: 0, region: "all" })
      return Effect.promise(async () => {
        const data = await pixels
        await gpu!.settled()
        check(!errors.length, errors.join("\n"))
        return (px: number, py: number) => {
          const offset = (py * 2 * width + px * 2) * 4
          return (data[offset]! << 16) | (data[offset + 1]! << 8) | data[offset + 2]!
        }
      })
    }
    const first = yield* paint()
    check(canvas.width === 128 && canvas.height === 128, "physical size")
    check(first(24, 24) === 0xff0000 && first(0, 0) === 0x0000ff, "shape and shader order")
    check(first(43, 45) === 0xffff00, "particle writer")
    check(first(20, 44) !== 0x0000ff, "bitmap upload")
    check(first(56, 26) === 0xff00ff, "custom draw of a child with the same key")
    check(first(1, 8) === 0x00ff00 && first(3, 8) === 0x0000ff, "instance count")
    x = 38
    count = 128
    const moved = yield* paint()
    check(moved(38, 24) === 0xff0000 && moved(24, 24) === 0x0000ff, "movement and clearing")
    check(moved(59, 8) === 0x00ff00, "batch growth")
    check(moved(56, 26) === 0xffffff, "updated shader uniforms")

    scale = .5
    count = 8
    yield* paint()
    check(Number(canvas.width) === 64 && Number(canvas.height) === 64, "dynamic pixel ratio")
    scale = 1
    count = 1
    for (let i = 0; i < cycles; i++) {
      const previous = gpu!, old = surface!
      previous.gpu.destroy()
      yield* Effect.promise(() => previous.lost)
      yield* handle.tick
      yield* presentUntil(handle, () => gpu !== previous)
      check(previous.disposed && old.disposed, "device replacement")
      check(Number(canvas.width) === 128, "size after recovery")
      const restored = yield* paint()
      check(restored(38, 24) === 0xff0000 && restored(20, 44) === first(20, 44), "restored picture")
    }
  }))
  check(gpu!.disposed && surface!.disposed, "scoped release")

  yield* Effect.scoped(Effect.gen(function*() {
    const element = yield* stage
    yield* presentUntil(yield* attach(element), () => seen.size === cycles + 2)
    yield* Effect.promise(() => gpu!.settled())
  }))
  check(gpu!.disposed && surface!.disposed, "second release")
  check(!errors.length, errors.join("\n"))
  return { cycles, devices: seen.size, errors }
}).pipe(Effect.provide(services), Effect.timeout("20 seconds"))
