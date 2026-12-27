/** Passes, resources and the shared device of `@arcadekit/vgpu`, read back as pixels from a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect } from "effect"
import { prepareShader } from "@vgpu/wgsl/prepare"
import * as V from "vgpu"
import { Input, Node, Seat } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, type Renderer } from "arcadekit/browser"
import { Vgpu } from "@arcadekit/vgpu"
import { presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

const size = [16, 8] as const
const black = "000000", red = "ff0000", green = "00ff00", blue = "0000ff", white = "ffffff"

const show = prepareShader(`
  @group(0) @binding(0) var image: texture_2d<f32>;
  @fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
    return textureLoad(image, vec2i(at.xy), 0);
  }
`)
const fill = prepareShader(`
  @group(0) @binding(0) var<uniform> color: vec4f;
  @fragment fn fs_main() -> @location(0) vec4f { return color; }
`)

const Step = Input.actions("Stage", { Next: Input.button() })

/** What one canvas shows. `step` is how often the test went on, and `image` is what its page was given. */
type Look = (h: Vgpu.Painting, step: number, image: Asset.Texture | undefined) => Renderer.Content<Vgpu.Node>
interface Shown {
  readonly look: Look
  readonly step: Effect.Effect<number>
  readonly image: Asset.Ref<Asset.Texture> | undefined
}
class Picture extends Node.Service<Picture>()("Picture", {
  make: Effect.fnUntraced(function*({ look, step, image }: Shown) {
    const loaded = image ? yield* Node.load(image) : Effect.undefined
    yield* Vgpu.paint(Effect.fnUntraced(function*(h) { return look(h, yield* step, yield* loaded) }))
    return { ready: Effect.map(loaded, one => !image || one !== undefined) }
  })
}) {}
const PictureView = Browser.surface(Picture, { size, until: picture => picture.ready })

/** A page that shows each of these on a canvas of its own. */
function beside(looks: readonly Look[], image?: Shown["image"]) {
  class Stage extends Node.Service<Stage>()("Stage", {
    make: Effect.fnUntraced(function*() {
      const step = yield* Node.state(0), pictures = yield* Node.group("Pictures", Picture)
      yield* Node.connect(Seat.anyone.pressed(Step.Next), () => step.update(n => n + 1))
      for (const look of looks) yield* pictures.spawn({ look, step: step.get, image })
    })
  }) {}
  return Browser.node(Stage, h => h.main(...h.nodes(PictureView)))
}

/** A page that shows one of these at a time. Each time the test goes on, the next one gets a new canvas. */
function inTurn(looks: readonly [Look, ...Look[]], image?: Shown["image"]) {
  class Stage extends Node.Service<Stage>()("Stage", {
    make: Effect.fnUntraced(function*() {
      const step = yield* Node.state(0), pictures = yield* Node.group("Pictures", Picture)
      const show = Effect.flatMap(step.get, n => pictures.spawn({ look: looks[n % looks.length]!, step: step.get, image }))
      yield* Node.connect(Seat.anyone.pressed(Step.Next), () =>
        Effect.andThen(Effect.andThen(pictures.free(), step.update(n => n + 1)), show))
      yield* show
    })
  }) {}
  return Browser.node(Stage, h => h.main(...h.nodes(PictureView)))
}

/** One renderer, with what its surfaces opened and drew. `colors` fails when one of them reported a GPU error. */
function game() {
  const devices: V.Gpu[] = [], errors: string[] = []
  const surfaces = new Map<unknown, V.Surface>()
  const drawn = new Set<unknown>()
  let frames = 0
  const { layer } = Vgpu.configure({
    pixelRatio: 1,
    onError: error => { errors.push(error.message) },
    beforeRender(gpu, surface) {
      frames++
      drawn.add(surface.canvas)
      surfaces.set(surface.canvas, surface)
      if (devices.includes(gpu)) return
      devices.push(gpu)
      gpu.gpu.addEventListener("uncapturederror", ({ error }) => { errors.push(error.message) })
    }
  })
  const attach = (page: ReturnType<typeof beside>) =>
    Effect.provide(Effect.flatMap(stage, element => Browser.attach(page, element)), [layer, Input.layer(Input.bind(Step, { Next: [] }))])
  return {
    devices, surfaces, frames: () => frames,
    play: (page: ReturnType<typeof beside>) => Effect.map(attach(page), handle => ({
      next: Effect.suspend(() => {
        handle.page.raise({ _tag: "@arcadekit/raised", source: "", node: handle.page.root.id, doing: Step.Next })
        return handle.tick
      }),
      /** Draw until every canvas has a picture, then read these columns of each, halfway down, as hex colors. */
      colors: (...columns: readonly number[]) => Effect.gen(function*() {
        drawn.clear()
        let pictures: readonly Promise<Uint8Array>[] = []
        yield* presentUntil(handle, () => {
          const canvases = Array.from(document.querySelectorAll("canvas"))
          if (!canvases.length || !canvases.every(canvas => drawn.has(canvas))) return false
          pictures = canvases.map(canvas => surfaces.get(canvas)!.color.read({ mipLevel: 0, region: "all" }))
          return true
        })
        const pixels = yield* Effect.promise(() => Promise.all(pictures))
        yield* Effect.promise(() => devices.at(-1)!.settled())
        expect(errors).toEqual([])
        return pixels.map(data => columns.map(x => {
          const at = (4 * size[0] + x) * 4
          return Array.from(data.subarray(at, at + 3), value => value.toString(16).padStart(2, "0")).join("")
        }))
      })
    }))
  }
}

/** Go on to a picture on another surface, and wait until the page has put it in place. Its canvas comes with a frame. */
const swapped = <E, R>(next: Effect.Effect<void, E, R>) => Effect.suspend(() => {
  const surface = () => document.querySelector("[data-arcadekit-surface]"), left = surface()
  return Effect.andThen(next, Effect.promise(() => vi.waitFor(() => {
    expect(surface()).toBeInstanceOf(HTMLElement)
    expect(surface()).not.toBe(left)
  })))
})

/** A red picture of 4 by 4 pixels. */
function redImage() {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 4
  const ink = canvas.getContext("2d")!
  ink.fillStyle = "#ff0000"
  ink.fillRect(0, 0, 4, 4)
  return Asset.texture(canvas.toDataURL())
}

/** Pictures that log when they are made and released. */
function gallery() {
  const log: string[] = []
  const picture = (name: string, paint: (gpu: V.Gpu, use: Vgpu.Use) => V.Effect) => Vgpu.resource((gpu, use) => {
    const target = V.target(gpu, { size })
    const painter = paint(gpu, use)
    V.frame(gpu, frame => frame.pass(target, painter))
    painter.dispose()
    log.push(`make ${name}`)
    return target
  }, target => {
    log.push(`release ${name}`)
    target.color.destroy()
  })
  return {
    log,
    painted: (name: string, color: readonly number[]) =>
      picture(name, gpu => V.effect(gpu, fill, { set: { color } })),
    copied: (name: string, from: Vgpu.Resource<V.Target>) =>
      picture(name, (gpu, use) => V.effect(gpu, show, { set: { image: use(from) } }))
  }
}

it.live("Vgpu shows what a compute pass and an offscreen pass with depth have just made", () => Effect.gen(function*() {
  /** Two shapes that overlap in the middle. The compute pass says which of them is near. */
  const depths = Vgpu.resource(gpu => V.storage(gpu, 8))
  const sort = Vgpu.resource((gpu, use) => V.compute(gpu, prepareShader(`
    @group(0) @binding(0) var<storage, read_write> depths: array<f32, 2>;
    @group(0) @binding(1) var<uniform> near: u32;
    @compute @workgroup_size(2) fn cs_main(@builtin(global_invocation_id) id: vec3u) {
      depths[id.x] = select(0.75, 0.25, id.x == near);
    }
  `), { set: { depths: use(depths) } }))
  const shapes = Vgpu.resource((gpu, use) => V.draw(gpu, {
    shader: prepareShader(`
      @group(0) @binding(0) var<storage, read> depths: array<f32, 2>;
      struct Shape { @builtin(position) at: vec4f, @location(0) color: vec4f }
      @vertex fn vs_main(@builtin(vertex_index) i: u32, @builtin(instance_index) shape: u32) -> Shape {
        let corners = array(vec2f(0, 0), vec2f(1, 0), vec2f(0, 1), vec2f(0, 1), vec2f(1, 0), vec2f(1, 1));
        let x = -1 + 0.5 * f32(shape) + 1.5 * corners[i].x;
        let colors = array(vec4f(0, 1, 0, 1), vec4f(1, 0, 0, 1));
        return Shape(vec4f(x, 2 * corners[i].y - 1, depths[shape], 1), colors[shape]);
      }
      @fragment fn fs_main(shape: Shape) -> @location(0) vec4f { return shape.color; }
    `),
    vertices: 6, instances: 2, set: { depths: use(depths) }
  }))
  const image = Vgpu.resource(gpu => V.target(gpu, { size, depth: true }))
  const { play, frames } = game()
  let runs = 0
  const page = yield* play(beside([(h, near) => [
    h.frame("shapes", ({ frame, use }) => {
      runs++
      use(sort).set({ near })
      frame.computePass(pass => pass.dispatch(use(sort), 1))
      frame.pass(use(image), use(shapes))
    }),
    h.effect("show", show, { image })
  ]]))
  // The red shape is drawn last. It still stays behind the green one.
  expect(yield* page.colors(2, 8, 14)).toEqual([[green, green, red]])
  yield* page.next
  expect(yield* page.colors(2, 8, 14)).toEqual([[green, red, red]])
  // What a node hands to `h.frame` runs for a frame and at no other time.
  expect(runs).toBe(frames())
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu releases what a node used when it goes away, and keeps what another surface uses", () =>
  Effect.gen(function*() {
    const { log, painted, copied } = gallery()
    const source = painted("source", [0, 1, 0, 1])
    const copy = copied("copy", source)
    const shared = painted("shared", [0, 0, 1, 1])
    const { play } = game()
    const left: Look = (h, step) => step > 0 ? [] : [
      h.effect("copy", show, { image: copy }),
      h.frame("shared", ({ use }) => { use(shared) })
    ]
    const right: Look = (h, step) => step > 1 ? [] : h.effect("shared", show, { image: shared })
    const page = yield* play(beside([left, right]))
    expect(yield* page.colors(8)).toEqual([[green], [blue]])
    expect(log.splice(0).toSorted()).toEqual(["make copy", "make shared", "make source"])
    yield* page.next
    expect(yield* page.colors(8)).toEqual([[black], [blue]])
    expect(log.splice(0)).toEqual(["release copy", "release source"])
    yield* page.next
    expect(yield* page.colors(8)).toEqual([[black], [black]])
    expect(log).toEqual(["release shared"])
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu makes the resources of every surface again on one new device after a loss", () => Effect.gen(function*() {
  const requested = vi.spyOn(GPUAdapter.prototype, "requestDevice")
  const { log, painted } = gallery()
  const shared = painted("shared", [0, 0, 1, 1])
  const { play, devices } = game()
  const left: Look = h => h.effect("shared", show, { image: shared })
  const right: Look = h => [
    h.frame("use", ({ use }) => { use(shared) }),
    h.effect("shared", show, use => ({ image: use(shared) })),
    h.rect("mark", { x: 0, y: 0, width: 8, height: 8, fill: 0xffffff })
  ]
  const page = yield* play(beside([left, right]))
  const pictures = [[blue, blue], [white, blue]]
  expect(yield* page.colors(4, 12)).toEqual(pictures)
  const first = devices[0]!
  first.gpu.destroy()
  yield* Effect.promise(() => first.lost)
  expect(yield* page.colors(4, 12)).toEqual(pictures)
  expect(first.disposed).toBe(true)
  expect(log).toEqual(["make shared", "release shared", "make shared"])
  expect(devices.length).toBe(2)
  expect(requested).toHaveBeenCalledTimes(2)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu opens no device and compiles nothing when a game comes back to a picture", () => Effect.gen(function*() {
  const requested = vi.spyOn(GPUAdapter.prototype, "requestDevice")
  const native = GPUDevice.prototype
  const compiled = [
    vi.spyOn(native, "createRenderPipeline"), vi.spyOn(native, "createRenderPipelineAsync"),
    vi.spyOn(native, "createComputePipeline"), vi.spyOn(native, "createComputePipelineAsync")
  ]
  const pipelines = () => compiled.reduce((sum, { mock }) => sum + mock.calls.length, 0)
  const { log, painted } = gallery()
  const image = painted("image", [0, 0, 1, 1])
  const total = Vgpu.resource(gpu => V.storage(gpu, 4))
  const count = Vgpu.resource((gpu, use) => V.compute(gpu, prepareShader(`
    @group(0) @binding(0) var<storage, read_write> count: u32;
    @compute @workgroup_size(1) fn cs_main() { count += 1; }
  `), { set: { count: use(total) } }))
  const { play } = game()
  const level: Look = h => [
    h.frame("count", ({ frame, use }) => frame.computePass(pass => pass.dispatch(use(count), 1))),
    h.effect("image", show, { image }),
    h.rect("mark", { x: 0, y: 0, width: 8, height: 8, fill: 0xffffff })
  ]
  const menu: Look = h => h.rect("menu", { x: 0, y: 0, width: 8, height: 8, fill: 0xff0000 })
  const page = yield* play(inTurn([level, menu]))
  expect(yield* page.colors(4, 12)).toEqual([[white, blue]])
  const first = pipelines()
  expect(first).toBeGreaterThan(0)
  yield* swapped(page.next)
  expect(yield* page.colors(4, 12)).toEqual([[red, black]])
  yield* swapped(page.next)
  expect(yield* page.colors(4, 12)).toEqual([[white, blue]])
  // The menu let go of the picture, so the level had to draw it again.
  expect(log).toEqual(["make image", "release image", "make image"])
  expect(pipelines()).toBe(first)
  expect(requested).toHaveBeenCalledTimes(1)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu makes a resource and uploads an image once for two surfaces", () => Effect.gen(function*() {
  const uploaded = vi.spyOn(GPUQueue.prototype, "copyExternalImageToTexture")
  const { log, painted } = gallery()
  const shared = painted("shared", [0, 0, 1, 1])
  const { play } = game()
  const at = (x: number): Look => (h, _, image) => [
    h.effect("shared", show, { image: shared }),
    h.sprite("image", image!, { x, y: 0, width: 8, height: 8 })
  ]
  const page = yield* play(beside([at(0), at(8)], redImage()))
  expect(yield* page.colors(4, 12)).toEqual([[red, blue], [blue, red]])
  expect(log).toEqual(["make shared"])
  expect(uploaded).toHaveBeenCalledTimes(1)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu takes the images and instances of a closed surface off the device", () => Effect.gen(function*() {
  const buffers = vi.spyOn(GPUDevice.prototype, "createBuffer"), textures = vi.spyOn(GPUDevice.prototype, "createTexture")
  const freed = [vi.spyOn(GPUBuffer.prototype, "destroy"), vi.spyOn(GPUTexture.prototype, "destroy")]
  // `GPUTextureUsage.COPY_DST` and `GPUBufferUsage.VERTEX`, which only the browser defines.
  const copied = 0x02, vertex = 0x20
  const live = () => {
    const gone = new Set<unknown>(freed.flatMap(({ mock }) => mock.contexts))
    const left = (made: readonly (GPUBuffer | GPUTexture)[], usage: number) =>
      made.filter(one => one.usage & usage && !gone.has(one)).length
    return {
      images: left(textures.mock.results.map(({ value }) => value), copied),
      instances: left(buffers.mock.results.map(({ value }) => value), vertex)
    }
  }
  const { play } = game()
  const level: Look = (h, _, image) => [
    h.sprite("image", image!, { x: 0, y: 0, width: 8, height: 8 }),
    h.rect("mark", { x: 8, y: 0, width: 8, height: 8, fill: 0x0000ff })
  ]
  const page = yield* play(inTurn([level, () => []], redImage()))
  for (let visit = 0; visit < 2; visit++) {
    expect(yield* page.colors(4, 12)).toEqual([[red, blue]])
    // The picture, and the white square that rectangles are made of.
    expect(live()).toEqual({ images: 2, instances: 1 })
    yield* swapped(page.next)
    expect(yield* page.colors(4, 12)).toEqual([[black, black]])
    expect(live()).toEqual({ images: 0, instances: 0 })
    yield* swapped(page.next)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu releases everything once and disposes the device when the host closes", () => Effect.gen(function*() {
  const { log, painted, copied } = gallery()
  const source = painted("source", [0, 1, 0, 1])
  const copy = copied("copy", source)
  const alive: boolean[] = []
  const watch = Vgpu.resource(gpu => gpu, gpu => { alive.push(!gpu.disposed) })
  const { play, devices, surfaces } = game()
  const left: Look = h => h.effect("copy", show, { image: copy })
  const right: Look = h => [h.frame("watch", ({ use }) => { use(watch) }), h.effect("source", show, { image: source })]
  yield* Effect.scoped(Effect.gen(function*() {
    const page = yield* play(beside([left, right]))
    expect(yield* page.colors(8)).toEqual([[green], [green]])
    expect(log.splice(0)).toEqual(["make source", "make copy"])
    expect(devices.map(gpu => gpu.disposed)).toEqual([false])
  }))
  expect(log).toEqual(["release copy", "release source"])
  expect(alive).toEqual([true])
  expect(Array.from(surfaces.values(), surface => surface.disposed)).toEqual([true, true])
  expect(devices.map(gpu => gpu.disposed)).toEqual([true])
}).pipe(Effect.provide(services)))

it.live.each(["a frame", "a binding"])("a Vgpu resource can draw a frame of its own, made by %s", first =>
  Effect.gen(function*() {
    const { painted } = gallery()
    const picture = painted("picture", [0, 1, 0, 1])
    const { play } = game()
    const page = yield* play(beside([h => [
      first === "a frame" ? h.frame("use", ({ use }) => { use(picture) }) : null,
      h.rect("left", { x: 0, y: 0, width: 8, height: 8, fill: 0xff0000 }),
      h.effect("picture", show, { image: picture }),
      h.rect("right", { x: 8, y: 0, width: 8, height: 8, fill: 0xff0000 })
    ]]))
    expect(yield* page.colors(4, 12)).toEqual([[green, red]])
  }).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu reads bindings from a function after every frame node has run", () => Effect.gen(function*() {
  const { painted } = gallery()
  const history = Vgpu.resource(gpu => ({
    newest: V.target(gpu, { size }), other: V.target(gpu, { size }), brush: V.effect(gpu, fill)
  }), ({ newest, other, brush }) => {
    newest.color.destroy()
    other.color.destroy()
    brush.dispose()
  })
  const mask = painted("mask", [1, 1, 0, 1])
  const both = prepareShader(`
    @group(0) @binding(0) var image: texture_2d<f32>;
    @group(0) @binding(1) var mask: texture_2d<f32>;
    @fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f {
      return textureLoad(image, vec2i(at.xy), 0) * textureLoad(mask, vec2i(at.xy), 0);
    }
  `)
  const { play } = game()
  const page = yield* play(beside([(h, step) => [
    h.effect("newest", both, use => ({ image: use(history).newest, mask })),
    h.frame("history", ({ frame, use }) => {
      const pictures = use(history)
      ;[pictures.newest, pictures.other] = [pictures.other, pictures.newest]
      frame.pass(pictures.newest, pictures.brush.set({ color: step === 0 ? [1, 0, 1, 1] : [0, 1, 1, 1] }))
    })
  ]]))
  expect(yield* page.colors(8)).toEqual([[red]])
  yield* page.next
  expect(yield* page.colors(8)).toEqual([[green]])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Vgpu reports the error that a frame callback throws in the middle of a pass", () =>
  Effect.gen(function*() {
    const mine = new Error("mine")
    const image = Vgpu.resource(gpu => V.target(gpu, { size }))
    const { play } = game()
    const page = yield* play(beside([h => h.frame("broken", ({ frame, use }) => frame.pass(use(image), () => { throw mine }))]))
    const exit = yield* Effect.exit(page.colors(8))
    expect(exit).toMatchObject({ _tag: "Failure" })
    if (exit._tag === "Failure") expect(Cause.squash(exit.cause)).toMatchObject({ _tag: "PaintFailed", cause: mine })
  }).pipe(Effect.scoped, Effect.provide(services)))
