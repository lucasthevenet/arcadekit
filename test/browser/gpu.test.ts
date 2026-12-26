/** Pictures of `@arcadekit/gpu`, read back as pixels from a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit } from "effect"
import { Node, Node3D } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser, type Renderer } from "arcadekit/browser"
import { Camera3D, Viewport } from "arcadekit/camera"
import { Quat, Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../surfaces.ts"
import { guard } from "./guard.ts"

guard()

const screen = [96, 64] as const
/** A node of a page that says this. */
function room<R>(make: Effect.Effect<void, never, R>, name = "Room") {
  class Room extends Node.Service<Room>()(name, { make: () => make }) {}
  return Room
}
/** What a picture is shown with, read again before each frame. */
const bound = <D extends object>(read: () => D, names: readonly string[] = Object.keys(read())) =>
  Object.fromEntries(names.map(name => [name, Effect.sync(() => read()[name as keyof D])])) as never

/** How often each canvas was painted. */
const paints = new WeakMap<HTMLCanvasElement | OffscreenCanvas, number>()
const { getCurrentTexture } = GPUCanvasContext.prototype
GPUCanvasContext.prototype.getCurrentTexture = function() {
  paints.set(this.canvas, (paints.get(this.canvas) ?? 0) + 1)
  return getCurrentTexture.call(this)
}
const painted = (canvas: HTMLCanvasElement | null) => canvas ? paints.get(canvas) ?? 0 : 0

// ---- Pictures

/** What a canvas shows right after it was painted. Later it is gone. */
class Shot {
  constructor(readonly width: number, readonly height: number, readonly data: Uint8ClampedArray) {}
  static of(canvas: HTMLCanvasElement) {
    const copy = new OffscreenCanvas(canvas.width, canvas.height), ink = copy.getContext("2d")!
    ink.drawImage(canvas, 0, 0)
    return new Shot(canvas.width, canvas.height, ink.getImageData(0, 0, canvas.width, canvas.height).data)
  }
  /** Red, green and blue at a place, where 0, 0 is the upper left and 1, 1 the lower right. */
  at(x: number, y: number) {
    const i = (Math.floor(y * this.height) * this.width + Math.floor(x * this.width)) * 4
    return Array.from(this.data.subarray(i, i + 3))
  }
  hex(x: number, y: number) { return this.at(x, y).map(n => n.toString(16).padStart(2, "0")).join("") }
}
/** How many pixels are further apart than `more`. */
function apart(a: Shot, b: Shot, more = 2) {
  expect([a.width, a.height]).toEqual([b.width, b.height])
  let count = 0
  for (let i = 0; i < a.data.length; i += 4) {
    if ([0, 1, 2].some(k => Math.abs(a.data[i + k]! - b.data[i + k]!) > more)) count++
  }
  return count
}

/** A canvas with one picture. `show` paints it from this data and says what the canvas shows. */
const play = <G>(picture: Gpu.Picture<G>, { size = screen, settings = {} }: {
  readonly size?: Renderer.PanelSize; readonly settings?: Gpu.Settings
} = {}) => Effect.gen(function*() {
  const errors: string[] = []
  const renderer = Gpu.configure({ pixelRatio: 1, onError: error => { errors.push(error.message) }, ...settings })
  const loaded = yield* renderer.load(picture), element = yield* stage
  let current: Gpu.Data<G> | undefined, time = 0
  const open = Effect.suspend(() => Effect.provide(
    Browser.attach(Gpu.surface(room(Gpu.show(loaded, bound(() => current as object))), { size }), element), renderer.layer))
  let handle: Effect.Success<typeof open> | undefined
  const canvas = () => element.querySelector("canvas")!
  return {
    errors, canvas, element,
    /** Show the first picture, as soon as the canvas is open or has another device after a loss. */
    ready: (data: Gpu.Data<G>) => Effect.gen(function*() {
      current = data
      const before = painted(canvas()), on = handle ??= yield* open
      let shot: Shot | undefined
      yield* presentUntil(on, () => {
        if (painted(canvas()) > before) shot = Shot.of(canvas())
        return shot !== undefined
      })
      return shot!
    }),
    show(data: Gpu.Data<G>) {
      current = data
      present(handle!, time += 16)
      return Shot.of(canvas())
    }
  }
})
/** What all devices of the page hold and are asked to do, from now on. */
function census() {
  const held = new Map<object, number>(), count = { submits: 0, uploaded: 0, bundles: 0, maps: 0, late: 0, made: 0 }
  const hold = <T extends GPUBuffer | GPUTexture | GPUQuerySet>(one: T, bytes: number) => {
    const destroy = one.destroy.bind(one)
    held.set(one, bytes)
    count.made++
    one.destroy = () => {
      held.delete(one)
      destroy()
    }
    return one
  }
  const pixel = { rgba8unorm: 4, "rgba8unorm-srgb": 4, rgba16float: 8, depth32float: 4 }
  const { createBuffer, createTexture, createQuerySet } = GPUDevice.prototype, { submit, writeBuffer } = GPUQueue.prototype
  const { beginRenderPass } = GPUCommandEncoder.prototype, { createRenderBundleEncoder } = GPUDevice.prototype
  vi.spyOn(GPUDevice.prototype, "createBuffer").mockImplementation(function(this: GPUDevice, options) {
    return hold(createBuffer.call(this, options), options.size)
  })
  vi.spyOn(GPUDevice.prototype, "createTexture").mockImplementation(function(this: GPUDevice, options) {
    const one = createTexture.call(this, options)
    return hold(one, one.width * one.height * one.depthOrArrayLayers * one.sampleCount * pixel[options.format as keyof typeof pixel])
  })
  vi.spyOn(GPUDevice.prototype, "createQuerySet").mockImplementation(function(this: GPUDevice, options) {
    return hold(createQuerySet.call(this, options), 0)
  })
  vi.spyOn(GPUQueue.prototype, "submit").mockImplementation(function(this: GPUQueue, buffers) {
    count.submits++
    return submit.call(this, buffers)
  })
  vi.spyOn(GPUQueue.prototype, "writeBuffer").mockImplementation(function(this: GPUQueue, ...args) {
    count.uploaded += args[4] ?? 0
    return writeBuffer.apply(this, args)
  })
  vi.spyOn(GPUDevice.prototype, "createRenderBundleEncoder").mockImplementation(function(this: GPUDevice, options) {
    count.bundles++
    return createRenderBundleEncoder.call(this, options)
  })
  vi.spyOn(GPUCommandEncoder.prototype, "beginRenderPass").mockImplementation(function(this: GPUCommandEncoder, options) {
    if (!Array.from(options.colorAttachments).length) count.maps++
    return beginRenderPass.call(this, options)
  })
  for (const name of ["createRenderPipeline", "createComputePipeline"] as const) {
    vi.spyOn(GPUDevice.prototype, name).mockImplementation(() => {
      count.late++
      throw new Error("A pipeline that the game has to wait for")
    })
  }
  return {
    count,
    get things() { return held.size },
    get bytes() { return Array.from(held.values()).reduce((sum, bytes) => sum + bytes, 0) },
    /** What was asked for since the last time. */
    since() {
      const seen = { ...count }
      for (const name of Object.keys(count) as (keyof typeof count)[]) count[name] = 0
      return seen
    }
  }
}

/** `GPUBufferUsage` and `GPUTextureUsage`, which TypeScript does not know. */
const usage = { read: 0x01, uniform: 0x40 | 0x80 | 0x08, attached: 0x10, seen: 0x10 | 0x04 }

// ---- The same scene twice

const lens = {
  eye: Vec3.make(1.6, 3.4, 4.4), target: Vec3.make(-0.2, 0.3, 0), up: Vec3.make(0, 1, 0),
  near: 0.1, far: 50, projection: { kind: "perspective", fov: 0.8 }
} as const
const camera: Gpu.Camera = lens
const sun = { sun: [0.9, 1, -0.4], around: [0, 0, 0], reach: 6 } as const
type Three = readonly [number, number, number]
interface Cube { readonly at: Three; readonly turn: number; readonly size: Three; readonly color: number }
const cubes: readonly Cube[] = [
  { at: [0, -0.5, 0], turn: 0, size: [9, 1, 9], color: 0x88aa66 },
  { at: [-1.2, 0.5, 0.4], turn: 0.5, size: [1, 1, 1], color: 0xff5533 },
  { at: [1.1, 0.9, -0.6], turn: -0.3, size: [0.6, 1.8, 0.6], color: 0x3366ff },
  { at: [0.2, 1.9, 1], turn: 1, size: [0.7, 0.4, 0.7], color: 0xffffff }
]

const yard = Gpu.given({
  camera: Gpu.eye(), sun: Gpu.eye({ size: [256, 256] }),
  cubes: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f", color: "color" })
})
const daylight = Gpu.wgsl`fn day(p: vec3f, n: vec3f) -> f32 {
  return .2 + .8 * max(dot(n, ${yard.sun.toward}(p)), 0.) * ${yard.sun.lit}(p, n);
}`
const yardThing = Gpu.thing({
  each: yard.cubes, shape: Gpu.box(), color: ({ each, at, normal }) => Gpu.wgsl`${each.color} * ${daylight}(${at}, ${normal})`
})
const yardPicture = Gpu.picture({ given: yard, sees: { camera: [yardThing], sun: [yardThing] }, show: yard.camera })

/** The yard without the renderer, down to the matrix of its map, which has 256 pixels along each side. */
const byHand = (cubes: readonly Cube[], shadows = true) => Effect.promise(async () => {
  const adapter = (await navigator.gpu.requestAdapter())!, device = await adapter.requestDevice()
  const code = `struct Cube { at: vec3f, turn: f32, size: vec3f, color: vec3f }
    struct Corner { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) normal: vec3f, @location(2) color: vec3f }
    @group(0) @binding(0) var<uniform> eye: mat4x4f;
    @group(0) @binding(1) var<storage, read> cubes: array<Cube>;
    @group(1) @binding(0) var<uniform> light: mat4x4f;
    @group(1) @binding(1) var map: texture_depth_2d;
    @group(1) @binding(2) var compare: sampler_comparison;
    @vertex fn corner(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Corner {
      let side = i / 6; let axis = side / 2; let sign = 1. - 2. * f32(side % 2);
      let flat = array(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(-1, -1), vec2f(1, 1), vec2f(-1, 1))[i % 6];
      var p = vec3f(sign, flat.x * sign, flat.y); var n = vec3f(sign, 0., 0.);
      if (axis == 1) { p = p.zxy; n = n.zxy; } else if (axis == 2) { p = p.yzx; n = n.yzx; }
      let cube = cubes[k]; let c = cos(cube.turn); let s = sin(cube.turn);
      p *= .5 * cube.size;
      let at = cube.at + vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s);
      return Corner(eye * vec4f(at, 1.), at, vec3f(n.x * c + n.z * s, n.y, n.z * c - n.x * s), cube.color);
    }
    @fragment fn color(v: Corner) -> @location(0) vec4f {
      let n = normalize(v.normal);
      let q = light * vec4f(v.at + n * 1.5 * ${2 * sun.reach / 256}, 1.);
      let lit = ${shadows ? "textureSampleCompareLevel(map, compare, q.xy * vec2f(.5, -.5) + .5, q.z - .0005)" : "1."};
      return vec4f(v.color * (.2 + .8 * max(dot(n, normalize(vec3f(${sun.sun.join(", ")}))), 0.) * lit), 1.);
    }`
  const module = device.createShaderModule({ code })
  const uniform = (data: ArrayLike<number>) => {
    const buffer = device.createBuffer({ size: data.length * 4, usage: usage.uniform })
    device.queue.writeBuffer(buffer, 0, Float32Array.from(data))
    return { buffer }
  }
  const unit = (v: readonly number[]) => v.map(n => n / Math.hypot(...v)), z = unit(sun.sun), x = unit([z[2]!, 0, -z[0]!])
  const y = [z[1]! * x[2]! - z[2]! * x[1]!, z[2]! * x[0]! - z[0]! * x[2]!, z[0]! * x[1]! - z[1]! * x[0]!], r = sun.reach
  const light = uniform([0, 1, 2].flatMap(i => [x[i]! / r, y[i]! / r, -z[i]! / (4 * r), 0]).concat(0, 0, 0.5, 1))
  const linear = (n: number) => n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4
  const rows = uniform(cubes.flatMap(({ at, turn, size, color }) =>
    [...at, turn, ...size, 0, linear(color >> 16), linear((color >> 8) & 255), linear(color & 255), 0]))
  const texture = (size: readonly [number, number], format: GPUTextureFormat, usage: number, sampleCount = 1) =>
    device.createTexture({ size: [...size], format, usage, sampleCount }).createView()
  const map = texture([256, 256], "depth32float", usage.seen)
  const canvas = new OffscreenCanvas(...screen), context = canvas.getContext("webgpu") as unknown as GPUCanvasContext
  const format = navigator.gpu.getPreferredCanvasFormat(), encoded = `${format as "rgba8unorm"}-srgb` as const
  context.configure({ device, format, viewFormats: [encoded] })
  const pipeline = (fragment: boolean) => device.createRenderPipeline({
    layout: "auto", vertex: { module }, primitive: { cullMode: "back" },
    depthStencil: { format: "depth32float", depthCompare: "less", depthWriteEnabled: true },
    ...fragment && { fragment: { module, targets: [{ format: "rgba16float" }] }, multisample: { count: 4 } }
  })
  const encoder = device.createCommandEncoder()
  const draw = (made: GPURenderPipeline, eye: GPUBindingResource, colorAttachments: GPURenderPassColorAttachment[], depth: GPUTextureView) => {
    const pass = encoder.beginRenderPass({
      colorAttachments, depthStencilAttachment: { view: depth, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" }
    })
    pass.setPipeline(made)
    pass.setBindGroup(0, device.createBindGroup({
      layout: made.getBindGroupLayout(0), entries: [{ binding: 0, resource: eye }, { binding: 1, resource: rows }]
    }))
    if (colorAttachments.length && shadows) {
      const compare = device.createSampler({ compare: "less-equal", magFilter: "linear", minFilter: "linear" })
      pass.setBindGroup(1, device.createBindGroup({
        layout: made.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: light }, { binding: 1, resource: map }, { binding: 2, resource: compare }]
      }))
    } else if (colorAttachments.length) {
      pass.setBindGroup(1, device.createBindGroup({ layout: made.getBindGroupLayout(1), entries: [{ binding: 0, resource: light }] }))
    }
    pass.draw(36, cubes.length)
    pass.end()
  }
  const seen = texture(screen, "rgba16float", usage.seen)
  draw(pipeline(false), light, [], map)
  draw(pipeline(true), uniform(Camera3D.make({ ...lens, viewport: Viewport.make(...screen) }).matrix), [{
    view: texture(screen, "rgba16float", usage.attached, 4), resolveTarget: seen, clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "discard"
  }], texture(screen, "depth32float", usage.attached, 4))
  const copy = device.createRenderPipeline({
    layout: "auto", vertex: { module: device.createShaderModule({ code: `@vertex fn all(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
      return vec4f(f32(i & 1u) * 4. - 1., f32(i >> 1u) * 4. - 1., 0., 1.); }` }) },
    fragment: { module: device.createShaderModule({ code: `@group(0) @binding(0) var image: texture_2d<f32>;
      @fragment fn copy(@builtin(position) at: vec4f) -> @location(0) vec4f { return textureLoad(image, vec2u(at.xy), 0); }` }), targets: [{ format: encoded }] }
  })
  const view = context.getCurrentTexture().createView({ format: encoded })
  const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] })
  pass.setPipeline(copy)
  pass.setBindGroup(0, device.createBindGroup({ layout: copy.getBindGroupLayout(0), entries: [{ binding: 0, resource: seen }] }))
  pass.draw(3)
  pass.end()
  device.queue.submit([encoder.finish()])
  const ink = new OffscreenCanvas(...screen).getContext("2d")!
  ink.drawImage(canvas, 0, 0)
  const shot = new Shot(...screen, ink.getImageData(0, 0, ...screen).data)
  device.destroy()
  return shot
})

it.live("Gpu paints cubes with a shadow as they are when written by hand", () => Effect.gen(function*() {
  const game = yield* play(yardPicture)
  yield* game.ready({ camera: null, sun: null, cubes: [] })
  const shot = game.show({ camera, sun, cubes }), far = (other: Shot) => apart(shot, other) / (screen[0] * screen[1])
  expect(far(yield* byHand(cubes))).toBeLessThan(0.002)
  // Without its shadows, or with a cube that stands a little to the side, it is another picture.
  expect(far(yield* byHand(cubes, false))).toBeGreaterThan(0.05)
  expect(far(yield* byHand(cubes.with(1, { ...cubes[1]!, at: [-1.1, 0.5, 0.4] })))).toBeGreaterThan(0.01)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu moves the map of a sun by whole pixels, so shadows do not crawl", () => Effect.gen(function*() {
  const all = census(), game = yield* play(yardPicture), still = yield* game.ready({ camera, sun, cubes })
  all.since()
  // A pixel of the map is 6 * 2 / 256 wide.
  game.show({ camera, sun: { ...sun, around: [0.01, 0, 0.01] }, cubes })
  expect(all.since().submits).toBe(0)
  for (const around of [[0.33, 0, 0], [0.5, 0.2, -0.71]] as const) {
    expect(apart(still, game.show({ camera, sun: { ...sun, around }, cubes }))).toBeLessThan(5)
    expect(all.since().maps).toBeGreaterThan(0)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu leaves out what an eye does not see, by its size and how far its corners go", () => Effect.gen(function*() {
  const field = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), dots: Gpu.list({ at: "vec3f", size: "f32" }) })
  // It stands beyond the right side, and its corners bring it to the middle.
  const dot = (moves: number | "anywhere") => Gpu.picture({ given: field, show: field.camera, sees: { camera: [Gpu.thing({
    each: field.dots, shape: Gpu.box(), moves, corner: ({ mesh, place }) => Gpu.wgsl`${place}(${mesh.position}) - vec3f(20., 0., 0.)`,
    color: () => Gpu.wgsl`vec3f(1.)`
  })] } })
  const data = (size: number) => ({ camera: above(10), dots: [{ at: [20, 0, 0], size }] }) as const
  const seen = (moves: number | "anywhere", size: number) => Effect.gen(function*() {
    return (yield* (yield* play(dot(moves))).ready(data(size))).hex(0.5, 0.5)
  })
  expect(yield* seen(0, 1)).toBe("000000")
  expect(yield* seen(20, 1)).toBe("ffffff")
  expect(yield* seen("anywhere", 1)).toBe("ffffff")
  // What is large reaches further by itself.
  expect(yield* seen(0, 30)).toBe("ffffff")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu gives a shader what the names say", () => Effect.gen(function*() {
  const room = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [32, 32] }), which: "u32",
    dots: Gpu.list({ at: "vec3f", turn: "quat", size: "vec3f", mark: "vec4u" })
  })
  const same = Gpu.wgsl`fn same(a: vec3f, b: vec3f) -> bool { return distance(a, b) < .01; }`
  const dot = Gpu.thing({
    each: room.dots, shape: Gpu.box(), carry: { place: "vec3f", turned: "vec3f", mark: "u32" }, moves: 0,
    corner: ({ mesh, carry, place, turn, normal, each }) => Gpu.wgsl`
      ${carry.place} = ${place}(${mesh.position});
      ${carry.turned} = ${turn}(vec3f(1., 0., 0.));
      ${carry.mark} = ${each.mark}.z;
      ${normal} = -${normal};
      return ${carry.place};`,
    color: ({ at, way, away, uv, normal, mesh, eye, carry, each }) => Gpu.wgsl`
      var right = array(
        ${same}(${at}, ${carry.place}),
        // Turned by a quarter around the upright, x is -z, and the box is 2 wide, 1 high and 4 deep.
        ${same}(${carry.turned}, vec3f(0., 0., -1.)),
        ${same}(${at} - ${each.at}, vec3f(${mesh.position}.z * 4., ${mesh.position}.y, -${mesh.position}.x * 2.)),
        ${same}(${normal}, -vec3f(${mesh.normal}.z, ${mesh.normal}.y, -${mesh.normal}.x)),
        ${same}(${eye} + ${way} * ${away}, ${at}) && abs(length(${way}) - 1.) < .001,
        ${same}(${eye}, ${room.camera.at}) && ${same}(${eye}, vec3f(1.6, 3.4, 4.4)),
        ${same}(${room.camera.project}(${at}), vec3f(${uv}, ${away})),
        ${same}(${room.camera.toward}(${at}), -${way}),
        ${same}(${room.sun.toward}(${at}), normalize(vec3f(.9, 1., -.4))),
        ${room.dots.count} == 2u && ${carry.mark} == 7u && ${each.mark}.w == 8u
      );
      return select(vec3f(1., 0., 0.), vec3f(0., 1., 0.), right[${room.which}]);`
  })
  const game = yield* play(Gpu.picture({ given: room, sees: { camera: [dot], sun: [] }, show: room.camera }))
  const half = Math.SQRT1_2, dots = [{ at: [0, 0.4, 0], turn: { x: 0, y: half, z: 0, w: half }, size: [2, 1, 4], mark: [5, 6, 7, 8] }] as const
  const data = { camera, sun, dots: [dots[0], { ...dots[0], at: [100, 0, 0] as const }] }
  yield* game.ready({ ...data, which: 99 })
  for (let which = 0; which < 10; which++) {
    const { data: pixels } = game.show({ ...data, which }), count = (k: number) => pixels.filter((n, i) => i % 4 === k && n > 0).length
    expect([which, count(0)]).toEqual([which, 0])
    expect(count(1)).toBeGreaterThan(500)
  }
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Memory and work

const field = Gpu.given({
  camera: Gpu.eye({ edges: "hard" }), night: "f32", tint: "color", dots: Gpu.list({ at: "vec3f", color: "color" })
})
const dots = Gpu.thing({ each: field.dots, shape: Gpu.box(0.9), color: ({ each }) => Gpu.wgsl`${each.color} * (1. - ${field.night})` })
const fieldPicture = Gpu.picture({ given: field, sees: { camera: [dots] }, show: field.camera })
/** From above, `wide` of the world along the shorter side. */
const above = (wide: number, x = 0): Gpu.Camera => ({
  eye: Vec3.make(x, 50, 0), target: Vec3.make(x, 0, 0), up: Vec3.make(0, 0, -1),
  near: 1, far: 100, projection: { kind: "orthographic", height: wide }
})
const crowd = (count: number, color = 0x00ff00) =>
  Array.from({ length: count }, (_, i) => ({ id: i, at: [i % 200 - 100, 0, Math.floor(i / 200) - 50] as const, color }))
const calm = { camera: above(100), night: 0, tint: 0 }

it.live("Gpu takes memory as rows come, gives it back when they are gone, and compiles nothing on the way", () => Effect.gen(function*() {
  const all = census(), game = yield* play(fieldPicture)
  yield* game.ready({ ...calm, dots: [] })
  const images = screen[0] * screen[1] * (8 + 4), empty = all.bytes - images
  expect(empty).toBeLessThan(400_000)
  let most = 0
  for (let count = 1; count < 20_000; count *= 3) {
    game.show({ ...calm, dots: crowd(count) })
    most = Math.max(most, all.bytes)
  }
  const full = game.show({ ...calm, dots: crowd(20_000) })
  // The rows have 32 bytes each, and what an eye sees 4. No more than twice that is ever held.
  expect(all.bytes - images).toBeGreaterThan(20_000 * 36)
  expect(all.bytes - images).toBeLessThan(empty + 20_000 * 36 * 2)
  expect([full.hex(0.02, 0.02), full.hex(0.5, 0.5), full.hex(0.98, 0.98)]).toEqual(["00ff00", "00ff00", "00ff00"])
  const few = crowd(3)
  for (let i = 0; i < 600; i++) game.show({ ...calm, dots: few })
  expect(all.bytes - images).toBeLessThan(empty + 10_000)
  // Rows that come back find room again.
  expect(game.show({ ...calm, dots: crowd(20_000, 0x0000ff) }).hex(0.98, 0.98)).toBe("0000ff")
  expect(all.count.late).toBe(0)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu does nothing while nothing changes, and little when little does", () => Effect.gen(function*() {
  const all = census(), game = yield* play(fieldPicture), rows = crowd(5000), camera = above(20, 0)
  yield* game.ready({ ...calm, camera, dots: rows })
  game.show({ ...calm, camera, dots: rows })
  all.since()
  // Another array with the same things, another camera that is the same, and a number that no shader reads.
  for (let i = 0; i < 100; i++) game.show({ camera: above(20), night: 0, tint: i, dots: [...rows] })
  expect(all.since()).toMatchObject({ submits: 0, bundles: 0, made: 0 })
  const moved = rows.with(2500, { id: 2500, at: [0, 0, 0], color: 0xff0000 })
  expect(game.show({ ...calm, camera, dots: moved }).hex(0.5, 0.5)).toBe("ff0000")
  const one = all.since()
  expect(one).toMatchObject({ bundles: 0, made: 0 })
  expect(one.uploaded).toBeLessThan(600)
  expect(game.show({ ...calm, camera: above(20, 1000), dots: moved }).hex(0.5, 0.5)).toBe("000000")
  expect(game.show({ ...calm, camera, dots: moved }).hex(0.5, 0.5)).toBe("ff0000")
  expect(game.show({ ...calm, camera, night: 1, dots: moved }).hex(0.5, 0.5)).toBe("000000")
  expect(all.since()).toMatchObject({ bundles: 0, made: 0 })
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu packs the meshes of rows together, and takes back the room of those that go", () => Effect.gen(function*() {
  const solid = { position: "vec3f", tint: "color" } as const
  const land = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), tiles: Gpu.list({ at: "vec3f", form: Gpu.mesh(solid) }) })
  const tile = Gpu.thing({ each: land.tiles, shape: "form", color: ({ mesh }) => Gpu.wgsl`${mesh.tint}` })
  const all = census(), game = yield* play(Gpu.picture({ given: land, sees: { camera: [tile] }, show: land.camera })), camera = above(16)
  /**
   * `count` quads on top of each other. The first is the left half of the tile and the last is the right half. Those in
   * between are white and lie below, so one that is drawn with the corners of another mesh can be seen.
   */
  const form = (count: number, tint: number): Gpu.MeshData<typeof solid> => ({
    position: Float32Array.from({ length: count * 12 }, (_, i) => {
      const quad = Math.floor(i / 12), corner = Math.floor(i / 3) % 4, right = corner === 2 || corner === 3
      const from = quad === count - 1 ? 0 : -0.5, to = quad === 0 ? 0 : 0.5
      return i % 3 === 0 ? right ? to : from : i % 3 === 1 ? quad % (count - 1) ? 0 : 1 : corner === 1 || corner === 2 ? 0.5 : -0.5
    }),
    tint: Uint32Array.from({ length: count * 4 }, (_, i) => Math.floor(i / 4) % (count - 1) ? white : tint),
    indices: Uint32Array.from({ length: count * 6 }, (_, i) => Math.floor(i / 6) * 4 + [0, 1, 2, 0, 2, 3][i % 6]!)
  })
  const tint = (i: number) => (i * 7919) & 0xffffff
  const tiles = Array.from({ length: 16 * 16 }, (_, i) => ({
    id: i, at: [i % 16 - 7.5, 0, Math.floor(i / 16) - 7.5] as const, form: form(2 + i % 40, tint(i))
  }))
  const seen = (shot: Shot) => tiles.map(({ at }) => [-0.3, 0.3].map(x => shot.hex(0.5 + (at[0] + x) / 24, 0.5 + at[2] / 16)))
  yield* game.ready({ camera, tiles: [] })
  const empty = all.bytes
  expect(seen(game.show({ camera, tiles }))).toEqual(tiles.map((_, i) => [hex(tint(i)), hex(tint(i))]))
  // They need 0.6 MB, in blocks that grow with what they have to hold.
  expect(all.bytes - empty).toBeLessThan(2_500_000)
  // Every third gets another mesh and every fifth goes, a few times over. The others stay where they are.
  let now = tiles
  for (let round = 1; round < 6; round++) {
    now = tiles.map((tile, i) => i % 3 === round % 3 ? { ...tile, form: form(2 + (i * round) % 50, tint(i + round)) } : now[i]!)
    const shot = game.show({ camera, tiles: now.filter((_, i) => i % 5 !== round % 5) })
    expect(seen(shot)).toEqual(now.map(({ form: { tint } }, i) => Array.from({ length: 2 }, () => hex(i % 5 !== round % 5 ? tint[0]! : 0))))
  }
  const full = all.bytes
  for (let i = 0; i < 70; i++) game.show({ camera, tiles: [] })
  expect(all.bytes - empty).toBeLessThan(40_000)
  expect(full - empty).toBeGreaterThan(200_000)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu takes little for many small meshes, and the same numbers in another object are the same mesh or image", () => Effect.gen(function*() {
  const solid = { position: "vec3f" } as const, indices = new Uint16Array([0, 1, 2, 0, 2, 3])
  const land = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }),
    tiles: Gpu.list({ at: "vec3f", form: Gpu.mesh(solid), skin: Gpu.image({ size: [4, 4], pixels: true }) })
  })
  const tile = Gpu.thing({ each: land.tiles, shape: "form", color: ({ each }) => Gpu.wgsl`${each.skin}(vec2f(.5)).rgb` })
  const all = census(), game = yield* play(Gpu.picture({ given: land, sees: { camera: [tile] }, show: land.camera })), camera = above(16)
  const images = vi.spyOn(GPUQueue.prototype, "writeTexture"), { data } = bitmap(4, 4, () => green)
  const plates = Array.from({ length: 1000 }, (_, i) => {
    const far = 0.2 + i / 5000
    return new Float32Array([-far, 0, -far, -far, 0, far, far, 0, far, far, 0, -far])
  })
  const tiles = (count: number, side: number) => plates.slice(0, count).map((position, i) => ({
    id: i, at: [side + i % 5, 0, i % 7] as const, form: { position, indices }, skin: { width: 4, height: 4, data }
  }))
  yield* game.ready({ camera, tiles: [] })
  const empty = all.bytes
  expect(game.show({ camera, tiles: tiles(1000, 0) }).hex(0.5, 0.5)).toBe("00ff00")
  expect(all.bytes - empty).toBeLessThan(2_000_000)
  all.since()
  // Only where they stand is new: 16 bytes for each row, and what every picture sends.
  expect(game.show({ camera, tiles: tiles(1000, 1) }).hex(0.5 + 1 / 24, 0.5)).toBe("00ff00")
  expect(all.since().uploaded).toBeLessThan(1000 * 16 + 30_000)
  expect(images).toHaveBeenCalledTimes(1)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu asks for a row only when its thing is another object", () => Effect.gen(function*() {
  const asked: number[] = []
  const world = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }),
    dots: Gpu.list({ at: "vec3f", color: "color" }, (x: { readonly x: number }) => { asked.push(x.x); return { at: [x.x, 0, 0], color: 0xffffff } })
  })
  const thing = Gpu.thing({ each: world.dots, shape: Gpu.box(), color: ({ each }) => Gpu.wgsl`${each.color}` })
  const game = yield* play(Gpu.picture({ given: world, sees: { camera: [thing] }, show: world.camera }))
  const [a, b, c] = [{ x: -4 }, { x: 0 }, { x: 4 }] as const, camera = above(10)
  yield* game.ready({ camera, dots: [a, b] })
  asked.length = 0
  game.show({ camera, dots: [a, b] })
  game.show({ camera, dots: [a, b, c] })
  expect(asked.splice(0)).toEqual([4])
  game.show({ camera, dots: [a, { x: 0 }, c] })
  expect(asked.splice(0)).toEqual([0])
  // With an id it may stand anywhere in the list.
  const [d, e, f] = [{ id: "d", x: -4 }, { id: "e", x: 0 }, { id: "f", x: 4 }] as const
  const at = (shot: Shot) => [-4, 0, 4].map(x => shot.hex(0.5 + x / 15, 0.5))
  game.show({ camera, dots: [d, e, f] })
  asked.length = 0
  expect(at(game.show({ camera, dots: [f, d, e] }))).toEqual(["ffffff", "ffffff", "ffffff"])
  expect(at(game.show({ camera, dots: [f, e] }))).toEqual(["000000", "ffffff", "ffffff"])
  expect(asked.splice(0)).toEqual([])
  expect(at(game.show({ camera, dots: [f, { ...e, x: -4 }] }))).toEqual(["ffffff", "000000", "ffffff"])
  expect(asked).toEqual([-4])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu keeps what stands still in a map of its own, and nobody can tell", () => Effect.gen(function*() {
  const garden = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [256, 256] }), floor: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f", color: "color" }),
    walkers: Gpu.list({ at: "vec3f", turn: "angle", size: "vec3f", color: "color" })
  })
  const light = Gpu.wgsl`fn day(p: vec3f, n: vec3f) -> f32 { return .2 + .8 * max(dot(n, ${garden.sun.toward}(p)), 0.) * ${garden.sun.lit}(p, n); }`
  const things = [garden.floor, garden.walkers].map(each =>
    Gpu.thing({ each, shape: Gpu.box(), color: ({ each, at, normal }) => Gpu.wgsl`${each.color} * ${light}(${at}, ${normal})` }))
  const picture = Gpu.picture({ given: garden, sees: { camera: things, sun: things }, show: garden.camera })
  const all = census(), game = yield* play(picture), floor = cubes.slice(0, 3)
  const walk = (i: number) => ({ camera, sun, floor, walkers: [{ ...cubes[3]!, at: [0.2 + Math.sin(i / 9) * 0.8, 1.4, 0.6] as const }] })
  yield* game.ready(walk(0))
  for (let i = 0; i < 50; i++) game.show(walk(i))
  all.since()
  const last = game.show(walk(50))
  // Only the map of what moves is painted again.
  expect(all.since().maps).toBe(1)
  // In its first picture everything stands still, so all of it is in one map.
  const fresh = yield* play(picture)
  expect(apart(last, yield* fresh.ready(walk(50)), 0)).toBe(0)
  // The picture says so only if the shadow of the one that walks is in it.
  expect(apart(last, fresh.show({ ...walk(50), walkers: [] }))).toBeGreaterThan(100)
  expect(apart(last, fresh.show({ ...walk(50), sun: null }))).toBeGreaterThan(100)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu adds up 300 lamps as a loop over all of them does", () => Effect.gen(function*() {
  const night = Gpu.given({ camera: Gpu.eye(), lamps: Gpu.list({ at: "vec3f", reach: "f32", color: "color" }) })
  const near = Gpu.sum(night.lamps, { normal: "vec3f" }, ({ each, at, normal }) => Gpu.wgsl`
    let way = ${each.at} - ${at};
    let part = 1. - length(way) / ${each.reach};
    return ${each.color} * part * part * dot(normalize(way), ${normal});`)
  const floor = Gpu.thing({ shape: Gpu.box([18, 1, 12]), color: ({ at, normal }) => Gpu.wgsl`${near}(${at}, ${normal})` })
  const game = yield* play(Gpu.picture({ given: night, sees: { camera: [floor] }, show: night.camera }))
  const roll = (i: number, k: number) => Math.abs(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1
  const lamps = Array.from({ length: 300 }, (_, i) => ({
    at: [roll(i, 1) * 20 - 10, 0.6 + roll(i, 2), roll(i, 3) * 14 - 7] as const, reach: 1 + roll(i, 4) * 2,
    color: [255, roll(i, 5) * 255, roll(i, 6) * 255].reduce((all, n) => all * 256 + Math.floor(n), 0)
  }))
  yield* game.ready({ camera: null, lamps })
  const shot = game.show({ camera: above(12), lamps }), unit = screen[1] / 12
  const light = (n: number) => n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4
  const shown = (n: number) => 255 * Math.min(1, n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055)
  const hand = new Shot(...screen, new Uint8ClampedArray(shot.data.length))
  for (let i = 0; i < screen[0] * screen[1]; i++) {
    const x = (i % screen[0] + 0.5 - screen[0] / 2) / unit, z = (Math.floor(i / screen[0]) + 0.5 - screen[1] / 2) / unit
    const total = [0, 0, 0]
    for (const { at, reach, color } of lamps) {
      const far = Math.hypot(at[0] - x, at[1] - 0.5, at[2] - z)
      if (far >= reach) continue
      const much = (1 - far / reach) ** 2 * (at[1] - 0.5) / far
      for (const k of [0, 1, 2]) total[k]! += light(((color >> (16 - 8 * k)) & 255) / 255) * much
    }
    hand.data.set(total.map(shown), i * 4)
  }
  expect(apart(shot, hand)).toBeLessThan(10)
  // Many lamps shine on most places, so one that was left out would show.
  expect(hand.data.reduce((sum, n) => sum + n, 0) / hand.data.length).toBeGreaterThan(40)
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- Images and light

/** From the front. Two units high it is three wide, so a square of 2 by 2 goes from 1/6 to 5/6. */
const facing = (height = 2, z = 10): Gpu.Camera => ({
  eye: Vec3.make(0, 0, z), target: Vec3.make(0, 0, 0), up: Vec3.make(0, 1, 0),
  near: 1, far: 100, projection: { kind: "orthographic", height }
})
const bitmap = (width: number, height: number, color: (x: number, y: number) => number): Gpu.Bitmap => ({
  width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, i) => {
    const pixel = i >> 2, c = color(pixel % width, Math.floor(pixel / width))
    return i % 4 === 3 ? 255 : (c >> (16 - 8 * (i % 4))) & 255
  })
})
const red = 0xff0000, green = 0x00ff00, blue = 0x0000ff, white = 0xffffff
const hex = (n: number) => n.toString(16).padStart(6, "0")

it.live("Gpu shows an image upright, as light, and as squares, tiles or numbers when it is told to", () => Effect.gen(function*() {
  const four = bitmap(2, 2, (x, y) => y ? x ? 0x808080 : blue : x ? green : red)
  const wall = Gpu.given({
    camera: Gpu.eye(), soft: Gpu.image(), hard: Gpu.image({ pixels: true }), tiles: Gpu.image({ pixels: true, tiles: true }),
    numbers: Gpu.image({ pixels: true, numbers: true }), which: "u32"
  })
  const thing = Gpu.thing({
    shape: Gpu.square(), corner: ({ mesh }) => Gpu.wgsl`${mesh.position} * 2.`, moves: 1,
    color: ({ mesh }) => Gpu.wgsl`
      switch ${wall.which} {
        case 0u: { return ${wall.hard}(${mesh.uv}).rgb; }
        case 1u: { return ${wall.soft}(${mesh.uv}).rgb; }
        case 2u: { return ${wall.tiles}(${mesh.uv} * 2.).rgb; }
        case 3u: { return ${wall.numbers}(${mesh.uv}).rgb; }
        default: { return ${wall.hard.pixel}(vec2u(0, 1)).rgb * ${wall.hard.size}.x * .5; }
      }`
  })
  const game = yield* play(Gpu.picture({ given: wall, sees: { camera: [thing] }, show: wall.camera }))
  const data = { camera: facing(), soft: four, hard: four, tiles: four, numbers: four }
  yield* game.ready({ ...data, which: 9 })
  const corners = (shot: Shot) => [[0.4, 0.2], [0.6, 0.2], [0.4, 0.8], [0.6, 0.8]].map(([x, y]) => shot.hex(x!, y!))
  const plain = ["ff0000", "00ff00", "0000ff", "808080"], shots = [0, 1, 2, 3, 4].map(which => game.show({ ...data, which }))
  expect(corners(shots[0]!)).toEqual(plain)
  expect(shots[0]!.hex(0.49, 0.2)).toBe("ff0000")
  // Between the pixels it blends as light does.
  expect(shots[1]!.at(0.5, 0.05).map(n => Math.abs(n - 188) < 12 || n === 0)).toEqual([true, true, true])
  expect(shots[1]!.hex(0.1, 0.5)).toBe("000000")
  expect([0.25, 0.42, 0.58, 0.75].map(x => shots[2]!.hex(x, 0.1))).toEqual(["ff0000", "00ff00", "ff0000", "00ff00"])
  // Half as a number is brighter on the screen than half of what a screen shows.
  expect(corners(shots[3]!)).toEqual(["ff0000", "00ff00", "0000ff", "bcbcbc"])
  expect(corners(shots[4]!)).toEqual(Array(4).fill("0000ff"))
  // Another object is another image, of another size too.
  expect(corners(game.show({ ...data, which: 0, hard: bitmap(1, 1, () => green) }))).toEqual(Array(4).fill("00ff00"))
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows a file of the assets as it shows the same pixels from the game", () => Effect.gen(function*() {
  const wall = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }), one: Gpu.image({ pixels: true }),
    cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [4, 4] }) })
  })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const alone = Gpu.thing({ shape: Gpu.square(), color: ({ mesh }) => Gpu.wgsl`${wall.one}(${mesh.uv}).rgb` })
  const color = (x: number, y: number) => y ? x ? 0x808080 : blue : x ? green : red
  const file = document.createElement("canvas"), ink = file.getContext("2d")!
  file.width = file.height = 2
  for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
    ink.fillStyle = `#${hex(color(x, y))}`
    ink.fillRect(x, y, 1, 1)
  }
  const picture = Gpu.picture({ given: wall, sees: { camera: [alone, card] }, show: wall.camera })
  const loaded = yield* Gpu.load(picture)
  let from: "file" | "game" = "file"
  const Page = room(Effect.gen(function*() {
    const image = yield* Node.load(Asset.texture(file.toDataURL()))
    // Until it is there, the picture shows one that the game has made.
    const skin = Effect.map(image, image => from === "file" && image || bitmap(2, 2, from === "file" ? () => 0 : color))
    yield* Gpu.show(loaded, { camera: facing(2), one: skin, cards: Effect.map(skin, skin => [{ at: [1.2, 0, 0], skin }]) })
  }))
  const element = yield* stage, canvas = () => element.querySelector("canvas")!
  const handle = yield* Effect.provide(Browser.attach(Gpu.surface(Page, { size: screen }), element), Gpu.layer)
  let shot: Shot | undefined
  yield* presentUntil(handle, () => {
    if (painted(canvas())) shot = Shot.of(canvas())
    return shot !== undefined && shot.hex(0.45, 0.3) !== "000000"
  })
  const corners = [[0.45, 0.3], [0.55, 0.3], [0.45, 0.7], [0.55, 0.7]].map(([x, y]) => shot!.hex(x!, y!))
  expect(corners).toEqual(["ff0000", "00ff00", "0000ff", "808080"])
  from = "game"
  present(handle, 16)
  expect(apart(shot!, Shot.of(canvas()))).toBe(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu makes smaller sizes of an image, so from afar it is as bright as from near", () => Effect.gen(function*() {
  // Squares of two by two. Sixteen of them fall on one pixel, whose middle is the middle of a square.
  const checks = bitmap(64, 64, (x, y) => ((x + 1 >> 1) + (y + 1 >> 1)) % 2 ? white : 0)
  const wall = Gpu.given({
    camera: Gpu.eye(), soft: Gpu.image(), hard: Gpu.image({ pixels: true }),
    cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [32, 32] }) })
  })
  const board = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const picture = (color: Gpu.Image) => Gpu.picture({
    given: wall, show: wall.camera,
    sees: { camera: [board, Gpu.thing({ shape: Gpu.square(), color: ({ mesh }) => Gpu.wgsl`${color}(${mesh.uv}).rgb` })] }
  })
  const data = { camera: facing(8), soft: checks, hard: checks, cards: [{ at: [2, 0, 0], skin: checks }] as const }
  const soft = yield* (yield* play(picture(wall.soft))).ready(data)
  // Half of the light of white. A row's image was scaled down to half its size on top of that.
  for (const x of [0.5, 0.5 + 2 / 12]) for (const n of soft.at(x, 0.5)) expect(Math.abs(n - 188)).toBeLessThan(4)
  const hard = yield* (yield* play(picture(wall.hard))).ready(data)
  expect(["000000", "ffffff"]).toContain(hard.hex(0.5, 0.5))
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu keeps the images of a list in one array, which grows, and rows with the same one share it", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [64, 64], pixels: true }) }) })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, mesh }) => Gpu.wgsl`${each.skin}(${mesh.uv}).rgb` })
  const all = census(), game = yield* play(Gpu.picture({ given: wall, sees: { camera: [card] }, show: wall.camera })), camera = facing(8)
  yield* game.ready({ camera, cards: [] })
  const before = all.bytes, tint = (i: number) => (i * 40) << 16 | (255 - i * 40) << 8 | (i % 2) * 255
  // Some have another size, and are scaled.
  const cards = Array.from({ length: 7 }, (_, i) => ({
    id: i, at: [i - 3, 0, 0] as const, skin: bitmap(i % 3 ? 64 : 5, i % 3 ? 64 : 160, () => tint(i))
  }))
  const seen = (shot: Shot, count: number) => Array.from({ length: count }, (_, i) => shot.hex(0.5 + (i - 3) / 12, 0.5))
  for (const count of [1, 2, 3, 5, 7]) {
    expect(seen(game.show({ camera, cards: cards.slice(0, count) }), 7)).toEqual(Array.from({ length: 7 }, (_, i) => hex(i < count ? tint(i) : 0)))
  }
  const layer = 64 * 64 * 4
  expect(all.bytes - before).toBeGreaterThan(7 * layer)
  expect(all.bytes - before).toBeLessThan(8 * layer + 2000)
  // A row that takes the image of another, and two that change places.
  const mixed = [0, 4, 3, 2]
  expect(seen(game.show({ camera, cards: mixed.map((skin, i) => ({ ...cards[i]!, skin: cards[skin]!.skin })) }), 4)).toEqual(mixed.map(i => hex(tint(i))))
  const same = Array.from({ length: 300 }, (_, i) => ({ id: i, at: [i % 7 - 3, 0, 0] as const, skin: cards[2]!.skin }))
  expect(seen(game.show({ camera, cards: same }), 7)).toEqual(Array(7).fill(hex(tint(2))))
  expect(all.bytes - before).toBeLessThan(8 * layer + 40_000)
  for (let i = 0; i < 70; i++) game.show({ camera, cards: null })
  expect(all.bytes - before).toBeLessThan(2 * layer)
  expect(seen(game.show({ camera, cards }), 7)).toEqual(cards.map((_, i) => hex(tint(i))))
}).pipe(Effect.scoped, Effect.provide(services)))

/** Linear light as the screen shows it. */
const shown = (n: number) => Math.round(255 * Math.min(1, n <= 0.0031308 ? n * 12.92 : 1.055 * n ** (1 / 2.4) - 0.055))

it.live("Gpu paints what lets light through far to near, from both sides, and it hides nothing", () => Effect.gen(function*() {
  const shop = Gpu.given({
    camera: Gpu.eye(), panes: Gpu.list({ at: "vec3f", color: "color" }), boxes: Gpu.list({ at: "vec3f", color: "color" }), light: "f32"
  })
  const both = { each: shop.panes, shape: Gpu.square(), sides: "both" } as const
  const pane = Gpu.thing({ ...both, blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
  const flare = Gpu.thing({ ...both, blend: "add", color: () => Gpu.wgsl`vec4f(0., 0., ${shop.light}, 1.)` })
  const shade = Gpu.thing({ ...both, blend: "multiply", color: () => Gpu.wgsl`vec4f(.5, 1., 1., ${shop.light})` })
  const box = Gpu.thing({ each: shop.boxes, shape: Gpu.box(0.5), color: ({ each }) => Gpu.wgsl`${each.color}` })
  const picture = (...things: readonly Gpu.Thing[]) => Gpu.picture({ given: shop, sees: { camera: things }, show: shop.camera })
  const game = yield* play(picture(pane, box))
  const panes = [{ id: 1, at: [0, 0, 0], color: green }, { id: 2, at: [0, 0, 1], color: blue }, { id: 3, at: [0, 0, -1], color: red }] as const
  const none = { boxes: [], light: 0 }, front = facing(4), back = facing(4, -10), middle = (shot: Shot) => shot.at(0.5, 0.5)
  yield* game.ready({ camera: null, panes, ...none })
  const [half, quarter, eighth] = [shown(0.5), shown(0.25), shown(0.125)]
  const near = (a: readonly number[], b: readonly number[]) => expect(a.map((n, i) => Math.abs(n - b[i]!) < 3 || [a, b])).toEqual([true, true, true])
  near(middle(game.show({ camera: front, panes, ...none })), [eighth, quarter, half])
  near(middle(game.show({ camera: back, panes, ...none })), [half, quarter, eighth])
  // In whatever order the rows come, and when one moves through the others.
  near(middle(game.show({ camera: back, panes: panes.toReversed(), ...none })), [half, quarter, eighth])
  near(middle(game.show({ camera: front, panes: [{ ...panes[2], at: [0, 0, 2] }, panes[0], panes[1]], ...none })), [half, eighth, quarter])
  // A box in the middle hides what is behind it, and is behind the rest, although the panes were painted at once.
  near(middle(game.show({ camera: front, panes, boxes: [{ at: [0, 0, 0.3], color: white }], light: 0 })), [half, half, 255])
  // The normal of what is seen from both sides faces the eye.
  const sheet = Gpu.thing({ ...both, color: ({ normal }) => Gpu.wgsl`${normal} * .5 + .5` })
  const sheets = yield* play(picture(sheet)), one = { panes: [panes[0]], ...none }
  near(middle(yield* sheets.ready({ camera: front, ...one })), [half, half, 255])
  near(middle(sheets.show({ camera: back, ...one })), [half, half, 0])
  // Neither does one of them hide what a later one paints behind it.
  const later = Gpu.thing({ each: shop.boxes, shape: Gpu.square(), blend: "over", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, .5)` })
  const first = yield* play(picture(flare, later))
  near(middle(yield* first.ready({ camera: front, panes: [panes[1]], boxes: [{ at: [0, 0, 0], color: green }], light: 0.5 })), [0, half, quarter])
  // Light adds to what is behind it and shade takes some away, and neither covers it.
  const lamps = yield* play(picture(box, flare, shade)), boxes = [{ at: [0, 0, -1], color: 0x808080 }] as const
  const flat = { camera: front, panes: [panes[0]], boxes }, gray = 0.2158605
  yield* lamps.ready({ ...flat, light: 0.1 })
  near(middle(lamps.show({ ...flat, light: 0 })), [128, 128, 128])
  near(middle(lamps.show({ ...flat, light: 0.5 })), [shown(gray * 0.75), 128, shown(gray + 0.5)])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu cuts holes into a thing and into its shadow, and lets light through what is see-through", () => Effect.gen(function*() {
  const hall = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [128, 128] }), sheets: Gpu.list({ at: "vec3f" }), panes: Gpu.list({ at: "vec3f" })
  })
  const flat = {
    shape: Gpu.square(), sides: "both", moves: 1,
    corner: ({ mesh, place }: { readonly mesh: { readonly position: Gpu.Value }; readonly place: Gpu.Hole }) =>
      Gpu.wgsl`${place}(${mesh.position}.xzy)`
  } as const
  const floor = Gpu.thing({ shape: Gpu.box([12, 0.1, 8]), color: ({ at, normal }) => Gpu.wgsl`vec3f(${hall.sun.lit}(${at}, ${normal}))` })
  // A sheet of 1 by 1 whose left half is a hole.
  const sheet = Gpu.thing({
    each: hall.sheets, ...flat, holes: ({ mesh }) => Gpu.wgsl`${mesh.uv}.x < .5`, color: () => Gpu.wgsl`vec3f(1., 0., 0.)`
  })
  const pane = Gpu.thing({ each: hall.panes, blend: "over", ...flat, color: () => Gpu.wgsl`vec4f(0., 0., 1., .5)` })
  const game = yield* play(Gpu.picture({ given: hall, sees: { camera: [floor, sheet, pane], sun: [floor, sheet, pane] }, show: hall.camera }))
  // The light comes from the upper left, so a shadow falls two units to the right of what throws it.
  const data = {
    camera: above(8), sun: { sun: [-1, 1, 0], around: [0, 0, 0], reach: 6 }, sheets: [{ at: [-3, 2, 0] }], panes: [{ at: [2, 2, 0] }]
  } as const
  yield* game.ready({ ...data, camera: null })
  const shot = game.show(data), place = (x: number) => shot.hex(0.5 + x / 12, 0.5)
  expect([place(-3.25), place(-2.75)]).toEqual(["ffffff", "ff0000"])
  expect([place(-1.5), place(-0.95)]).toEqual(["ffffff", "000000"])
  expect(shot.at(0.5 + 2 / 12, 0.5)[2]).toBe(255)
  expect(place(4)).toBe("ffffff")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu lets bright things glow, and never shows more than a screen can", () => Effect.gen(function*() {
  const sky = Gpu.given({ camera: Gpu.eye(), light: "f32" })
  const lamp = Gpu.thing({ shape: Gpu.box(0.5), color: () => Gpu.wgsl`vec3f(1., .5, .25) * ${sky.light}` })
  const picture = (show: Gpu.Image) => Gpu.picture({ given: sky, sees: { camera: [lamp] }, show })
  const plain = yield* play(picture(sky.camera)), glowing = yield* play(picture(Gpu.glow(sky.camera)))
  const strong = yield* play(picture(Gpu.glow(sky.camera, 3)))
  // Red where the light is more than a screen can show, and green where there is some.
  const checked = Gpu.glow(sky.camera, 3), check = Gpu.paint({
    name: "check", color: ({ uv }) => Gpu.wgsl`let c = ${checked}(${uv}).rgb; return vec4f(f32(any(c > vec3f(1.))), f32(any(c > vec3f(.01))), 0., 1.);`
  })
  const checking = yield* play(picture(check)), camera = facing(4)
  for (const game of [plain, glowing, strong, checking]) yield* game.ready({ camera: null, light: 0 })
  const beside = [0.62, 0.5] as const, dark = { camera, light: 0.5 }, bright = { camera, light: 20 }
  expect(plain.show(bright).hex(0.5, 0.5)).toBe("ffffff")
  expect(plain.show(bright).at(...beside)).toEqual([0, 0, 0])
  const halo = glowing.show(bright)
  expect(halo.at(...beside)[0]).toBeGreaterThan(20)
  expect(halo.at(...beside)[0]).toBeGreaterThan(halo.at(0.75, 0.5)[0]!)
  expect(halo.at(0.75, 0.5)[0]).toBeGreaterThan(halo.at(0.95, 0.5)[0]!)
  expect(strong.show(bright).at(...beside)[0]).toBeGreaterThan(halo.at(...beside)[0]!)
  const checks = checking.show(bright)
  expect([checks.hex(0.5, 0.5), checks.hex(...beside)]).toEqual(["00ff00", "00ff00"])
  expect(Array.from(checks.data).some((n, i) => i % 4 === 0 && n > 0)).toBe(false)
  // What is not bright stays as it is.
  expect(apart(glowing.show(dark), plain.show(dark), 1)).toBe(0)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows nothing where the view gives null", () => Effect.gen(function*() {
  const solid = { position: "vec3f" } as const
  const plate = (y: number): Gpu.MeshData<typeof solid> => ({
    position: new Float32Array([-1, y - 0.4, 0, 1, y - 0.4, 0, 1, y + 0.4, 0, -1, y + 0.4, 0]), indices: new Uint16Array([0, 1, 2, 0, 2, 3])
  })
  const room = Gpu.given({
    camera: Gpu.eye(), sun: Gpu.eye({ size: [64, 64] }), statue: Gpu.mesh(solid), dots: Gpu.list({ at: "vec3f" }),
    plates: Gpu.list({ at: "vec3f", form: Gpu.mesh(solid) })
  })
  const lit = ({ at, normal }: { readonly at: Gpu.Value; readonly normal: Gpu.Value }) => Gpu.wgsl`vec3f(${room.sun.lit}(${at}, ${normal}))`
  const things = [
    Gpu.thing({ shape: room.statue, color: lit }), Gpu.thing({ each: room.dots, shape: Gpu.box(0.8), color: lit }),
    Gpu.thing({ each: room.plates, shape: "form", color: lit })
  ]
  const picture = Gpu.picture({ given: room, sees: { camera: things, sun: things }, show: room.camera })
  const game = yield* play(picture, { settings: { background: 0x102030 } })
  const full = { camera: facing(6), sun: null, statue: plate(2), dots: [{ at: [0, 0, 0] }], plates: [{ at: [0, 0, 0], form: plate(-2) }] } as const
  const seen = (shot: Shot) => [1 / 6, 1 / 2, 5 / 6].map(y => shot.hex(0.5, y)), no = "102030", yes = "ffffff"
  expect(seen(yield* game.ready({ camera: null, sun: null, statue: null, dots: null, plates: null }))).toEqual([no, no, no])
  // Without a sun there is no shadow.
  expect(seen(game.show(full))).toEqual([yes, yes, yes])
  expect(seen(game.show({ ...full, statue: null }))).toEqual([no, yes, yes])
  expect(seen(game.show({ ...full, dots: null }))).toEqual([yes, no, yes])
  expect(seen(game.show({ ...full, plates: [{ at: [0, 0, 0], form: null }] }))).toEqual([yes, yes, no])
  expect(seen(game.show({ ...full, plates: null }))).toEqual([yes, yes, no])
  // A sun from behind puts all of it in the dark.
  expect(seen(game.show({ ...full, sun: { sun: [0, 0, -1], around: [0, 0, 0], reach: 4 } }))[1]).toBe("000000")
  expect(seen(game.show({ ...full, camera: null }))).toEqual([no, no, no])
  expect(seen(game.show(full))).toEqual([yes, yes, yes])
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- What goes wrong

/** Load a picture that cannot be loaded, and say why not. */
const refused = <G>(picture: Gpu.Picture<G>) => Effect.gen(function*() {
  const error = yield* Effect.flip(Gpu.load(picture))
  expect(error._tag).toBe("RendererUnavailable")
  expect(error.backend).toBe("gpu")
  expect(error.cause).toBeInstanceOf(Error)
  return (error.cause as Error).message
}).pipe(Effect.scoped)
/** How a line ends that names this file, some lines below the one that asks. */
const below = (down: number) => `:${Number(/gpu\.test\.ts[^:]*:(\d+)/.exec(new Error().stack!.split("\n")[2]!)![1]) + down}\n`

it.live("Gpu says which thing or paint the browser refuses, why, and where it stands", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye({ size: [8, 8] }), dots: Gpu.list({ at: "vec3f", heat: "f32" }) })
  const good = Gpu.thing({ shape: Gpu.box(), color: () => Gpu.wgsl`vec3f(1.)` })
  const picture = (thing: Gpu.Thing, show: Gpu.Image = room.camera) => Gpu.picture({ given: room, sees: { camera: [good, thing], sun: [] }, show })
  let where = ""
  const thing = Gpu.thing({
    each: room.dots, shape: Gpu.box(),
    color: ({ each }) => {
      where = below(3)
      return Gpu.wgsl`
        let heat = ${each.heat};
        return vec3f(heat) * nothing;`
    }
  })
  const message = yield* refused(picture(thing))
  expect(message).toContain('Thing 2 that "camera" sees, for each of "dots",')
  expect(message).toContain("unresolved value 'nothing'")
  expect(message).toMatch(/gpu\.test\.ts/)
  expect(message).toContain(where)
  // In the corner, and in a function of another piece.
  const wrong = () => {
    where = below(1)
    return Gpu.wgsl`fn wrong(p: vec3f) -> vec3f { return p * vec2f(1.); }`
  }
  const bent = yield* refused(picture(Gpu.thing({
    each: room.dots, shape: Gpu.box(), moves: 1, corner: ({ mesh }) => Gpu.wgsl`${wrong()}(${mesh.position})`, color: () => Gpu.wgsl`vec3f(1.)`
  })))
  expect(bent).toContain(where)
  const paint = Gpu.paint({
    name: "lens",
    color: ({ uv }) => {
      where = below(1)
      return Gpu.wgsl`${room.camera}(${uv}).rgb`
    }
  })
  const says = yield* refused(picture(good, paint))
  expect(says).toContain('The paint "lens"')
  expect(says).toContain(where)
}))

it.live("Gpu tells apart eyes that are seen from eyes that shine", () => Effect.gen(function*() {
  const room = Gpu.given({ camera: Gpu.eye(), sun: Gpu.eye({ size: [8, 8] }) })
  const reads = (eye: Gpu.Eye) => Gpu.thing({ shape: Gpu.box(), color: ({ uv }) => Gpu.wgsl`${eye}(${uv}).rgb` })
  const lit = Gpu.thing({ shape: Gpu.box(), color: ({ at, normal }) => Gpu.wgsl`vec3f(${room.sun.lit}(${at}, ${normal}))` })
  const both = yield* refused(Gpu.picture({ given: room, sees: { camera: [lit, reads(room.sun)], sun: [] }, show: room.camera }))
  expect(both).toContain('"sun"')
  expect(both).toContain("Declare two eyes")
  const circle = yield* refused(Gpu.picture({ given: room, sees: { camera: [reads(room.sun)], sun: [reads(room.camera)] }, show: room.camera }))
  expect(circle).toMatch(/"camera" and "sun" read each other's image.*Declare two eyes/)
}))

it.live("Gpu fails to load without WebGPU or what it needs of it", () => Effect.gen(function*() {
  const picture = Gpu.picture({ given: yard, sees: { camera: [], sun: [] }, show: yard.camera })
  const gpu = vi.spyOn(navigator, "gpu", "get").mockReturnValue(undefined as never)
  expect(yield* refused(picture)).toBe("This browser has no WebGPU")
  gpu.mockRestore()
  const request = vi.spyOn(GPU.prototype, "requestAdapter").mockResolvedValue(null)
  expect(yield* refused(picture)).toBe("This browser has no graphics card for WebGPU")
  request.mockRestore()
  const features = vi.spyOn(GPUAdapter.prototype, "features", "get").mockReturnValue(new Set() as never)
  expect(yield* refused(picture)).toContain("indirect-first-instance")
  features.mockRestore()
  // Trying again works.
  yield* Effect.scoped(Gpu.load(picture))
}))

/** Why a panel stopped. */
function fault(show: () => unknown) {
  try { show() } catch (error) { return String(error instanceof Error ? error.cause : error) }
  throw new Error("Nothing went wrong")
}

it.live("Gpu refuses a picture of another renderer, or one whose scope has closed", () => Effect.gen(function*() {
  const one = Gpu.configure({ pixelRatio: 1 }), other = Gpu.configure({ pixelRatio: 1 })
  const show = (loaded: Gpu.Loaded<typeof field>, options = {}) => Effect.gen(function*() {
    const handle = yield* Browser.attach(Gpu.surface(room(Gpu.show(loaded, { ...calm, dots: null })), { size: screen, ...options }), yield* stage)
    yield* presentUntil(handle, () => false)
  }).pipe(Effect.provide(one.layer), Effect.scoped, Effect.exit, Effect.map(exit => Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "It goes on"))
  const ours = yield* one.load(fieldPicture)
  expect(yield* show(yield* other.load(fieldPicture))).toContain("loaded in a scope that has closed, or by another renderer")
  expect(yield* show(yield* Effect.scoped(one.load(fieldPicture)))).toContain("loaded in a scope that has closed, or by another renderer")
  expect(yield* show(ours, { crossfadeMs: 100 })).toContain("Crossfades")
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu names the list that has outgrown the card", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye(), heat: "f32", cards: Gpu.list({ at: "vec3f", skin: Gpu.image({ size: [1, 1] }) }) })
  const card = Gpu.thing({ each: wall.cards, shape: Gpu.square(), color: ({ each, uv }) => Gpu.wgsl`${each.skin}(${uv}).rgb * ${wall.heat}` })
  const game = yield* play(Gpu.picture({ given: wall, sees: { camera: [card] }, show: wall.camera })), base = { camera: facing(), heat: 1 }
  yield* game.ready({ ...base, cards: [] })
  const many = Array.from({ length: 257 }, (_, id) => ({ id, at: [0, 0, 0] as const, skin: bitmap(1, 1, () => id) }))
  expect(fault(() => game.show({ ...base, cards: many }))).toMatch(/"skin" of "cards" has 257 different ones, .* takes 256/)
  // As if this card took no more than a million bytes for one list.
  vi.spyOn(GPUSupportedLimits.prototype, "maxBufferSize", "get").mockReturnValue(1e6)
  const crowded = yield* play(fieldPicture), rows = (count: number) => ({ ...calm, dots: crowd(count) })
  yield* crowded.ready(rows(20_000))
  expect(fault(() => crowded.show(rows(40_000)))).toContain('The list "dots" needs 1.2 MB, and this graphics card has 1 MB for one list')
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu says what is wrong with what a picture is shown with", () => Effect.gen(function*() {
  const wrong = [{ at: undefined as never, color: red }], right = { ...calm, camera: above(4) }
  const twins = [{ id: 1, at: [0, 0, 0], color: red }, { id: 1, at: [1, 0, 0], color: red }] as const
  for (const [data, says] of [
    [{ ...right, dots: wrong }, 'Row 0 of the list "dots": "at" is missing'],
    [{ ...right, dots: [{ at: [0, 0, 0], color: "red" as never }] }, "is no color"],
    [{ ...right, dots: twins }, 'Two things of the list "dots" have the id 1'],
    [{ ...right, night: undefined as never, dots: [] }, '"night" is missing']
  ] as const) {
    const game = yield* play(fieldPicture)
    yield* game.ready({ ...right, dots: [] })
    expect(fault(() => game.show(data))).toContain(says)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu drops a picture that was broken off half way, and other canvases go on", () => Effect.gen(function*() {
  const wall = Gpu.given({ camera: Gpu.eye({ edges: "hard" }), poster: Gpu.image() }), errors: string[] = []
  const box = Gpu.thing({ shape: Gpu.box(), color: ({ mesh }) => Gpu.wgsl`${wall.poster}(${mesh.uv}).rgb` })
  const renderer = Gpu.configure({ pixelRatio: 1, onError: error => { errors.push(error.message) } })
  const loaded = yield* renderer.load(Gpu.picture({ given: wall, sees: { camera: [box] }, show: wall.camera }))
  const panel = (view: () => { readonly tint: number; readonly breaks?: true }) => Effect.gen(function*() {
    const poster = Effect.sync(() => bitmap(8, 8, () => view().tint))
    const Page = room(Effect.gen(function*() {
      yield* Gpu.show(loaded, { camera: facing(), poster })
      yield* Gpu.show(loaded, { camera: facing(), poster: Effect.map(poster, poster => view().breaks ? undefined as never : poster) })
    }))
    const element = yield* stage, handle = yield* Browser.attach(Gpu.surface(Page, { size: screen }), element)
    yield* presentUntil(handle, () => painted(element.querySelector("canvas")) > 0)
    return () => {
      present(handle)
      return Shot.of(element.querySelector("canvas")!).hex(0.5, 0.5)
    }
  }).pipe(Effect.provide(renderer.layer))
  const other = yield* panel(() => ({ tint: green }))
  yield* Effect.scoped(Effect.gen(function*() {
    let breaks = false
    const broken = yield* panel(() => ({ tint: red, ...breaks && { breaks } }))
    expect(broken()).toBe("ff0000")
    breaks = true
    expect(fault(broken)).toContain('"poster" is missing')
  }))
  expect(other()).toBe("00ff00")
  yield* Effect.sleep("50 millis")
  expect(errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

/** Every device that is opened from now on. */
function devices() {
  const opened: GPUDevice[] = [], { requestDevice } = GPUAdapter.prototype
  vi.spyOn(GPUAdapter.prototype, "requestDevice").mockImplementation(async function(this: GPUAdapter, options) {
    const device = await requestDevice.call(this, options)
    opened.push(device)
    return device
  })
  return opened
}

it.live("Gpu reports what the card refuses while the game goes on", () => Effect.gen(function*() {
  const opened = devices(), game = yield* play(fieldPicture), data = { ...calm, camera: above(4), dots: [{ at: [0, 0, 0], color: red }] } as const
  yield* game.ready(data)
  opened[0]!.createBuffer({ size: 7, usage: usage.read | usage.uniform })
  yield* Effect.promise(() => vi.waitFor(() => { expect(game.errors.length).toBe(1) }))
  opened[0]!.dispatchEvent(new GPUUncapturedErrorEvent("uncapturederror", { error: new GPUOutOfMemoryError("The card is full") }))
  expect(game.errors[1]).toContain("The card is full")
  expect(game.show({ ...data, dots: [{ at: [0, 0, 0], color: blue }] }).hex(0.5, 0.5)).toBe("0000ff")
}).pipe(Effect.scoped, Effect.provide(services)))

// ---- What nodes give

const bay = Gpu.given({
  camera: Gpu.eye({ edges: "hard" }), sun: Gpu.eye({ size: [64, 64] }),
  boats: Gpu.list({ at: "vec3f", turn: "quat", size: "vec3f", color: "color" }), posts: Gpu.list({ at: "vec3f", turn: "angle", color: "color" })
})
const paintOf = (each: { readonly color: Gpu.Value<"color"> }) => Gpu.wgsl`${each.color}`
const boat = Gpu.thing({ each: bay.boats, shape: Gpu.box(), color: ({ each }) => paintOf(each) })
const post = Gpu.thing({ each: bay.posts, shape: Gpu.box(), color: ({ each }) => paintOf(each) })
const bayPicture = Gpu.picture({ given: bay, sees: { camera: [boat, post], sun: [boat, post] }, show: bay.camera })
const fromAll = { camera: Gpu.fromNodes, sun: Gpu.fromNodes, boats: Gpu.fromNodes, posts: Gpu.fromNodes }
const down = Quat.fromAxisAngle(Vec3.unitX, -Math.PI / 2), left = Quat.fromAxisAngle(Vec3.unitY, Math.PI / 2)
const wide = { near: 1, far: 100, projection: { kind: "orthographic", height: 8 } } as const

/** A page of nodes that is ticked and painted by hand. */
const page = <R>(make: (loaded: Gpu.Loaded<typeof bay>) => Effect.Effect<void, never, R>) => Effect.gen(function*() {
  const loaded = yield* Gpu.load(bayPicture), element = yield* stage, canvas = () => element.querySelector("canvas")!
  const handle = yield* Browser.attach(Gpu.surface(room(make(loaded)), { size: screen }), element)
  let shot: Shot | undefined
  const paint = () => {
    const before = painted(canvas())
    present(handle)
    if (painted(canvas()) > before) shot = Shot.of(canvas())
  }
  return {
    handle, paint, canvas,
    ready: presentUntil(handle, () => {
      if (painted(canvas())) shot = Shot.of(canvas())
      return shot !== undefined
    }),
    /** The color at a place of the bay, of which 12 by 8 can be seen. */
    see: (x: number, z: number) => shot!.hex(0.5 + x / 12, 0.5 + z / 8)
  }
}).pipe(Effect.provide(Gpu.layer))

it.live("Gpu puts the row of a node where the node is, and takes it away with the node", () => Effect.gen(function*() {
  let turned = false, sunk = false, tint = red
  class Flag extends Node.Service<Flag>()("Flag", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 2, y: 0, z: 0 })
    yield* Gpu.row(bay.posts, { color: blue })
  }) }) {}
  class Boat extends Node.Service<Boat>()("Boat", { make: Effect.fnUntraced(function*() {
    const place = yield* Node3D.place({ x: 1, y: 0, z: 1 })
    yield* Node.process(Effect.suspend(() => place.update(pose => ({ ...pose, rotation: turned ? left : Quat.identity }))))
    // As seen from the boat, so it goes around with it.
    yield* Gpu.row(bay.boats, { at: [0, 0, 1], size: [3, 1, 0.5], color: Effect.sync(() => tint) })
    yield* Flag.add("Flag")
  }) }) {}
  const { handle, paint, ready, see, canvas } = yield* page(loaded => Effect.gen(function*() {
    const boats = yield* Node.group("Boats", Boat)
    yield* boats.spawn()
    yield* Node.process(Effect.suspend(() => sunk ? boats.free() : Effect.void))
    yield* Gpu.show(loaded, { ...fromAll, camera: above(8) })
  }))
  yield* ready
  expect([see(1, 2), see(2.2, 2), see(3, 1), see(1, 1)]).toEqual(["ff0000", "ff0000", "0000ff", "000000"])
  const still = painted(canvas())
  yield* handle.tick
  paint()
  expect(painted(canvas())).toBe(still)
  tint = green
  paint()
  expect(see(1, 2)).toBe("00ff00")
  turned = true
  yield* handle.tick
  paint()
  // A quarter turn to the left: what was to the right is ahead, and what was behind is to the right.
  expect([see(2, 1), see(2, 2.2), see(1, -1), see(1, 2), see(3, 1)]).toEqual(["00ff00", "00ff00", "0000ff", "000000", "000000"])
  sunk = true
  yield* handle.tick
  paint()
  expect([see(2, 1), see(1, -1)]).toEqual(["000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu looks from the first node that says so, along -z of it or at its target, and from the next one after it", () => Effect.gen(function*() {
  let gone = 0
  const eye = (at: Node3D.At, target?: Vec3.Vec3) => {
    class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
      yield* Node3D.place(at)
      yield* Gpu.look(bay.camera, { ...wide, ...target && { target } })
    }) }) {}
    return Eye
  }
  const One = eye({ x: 3, y: 20, z: 0, rotation: down }), Two = eye({ x: 0, y: 0, z: 20 }, Vec3.zero)
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts: [{ at: [3, 0, 2], turn: 0, color: red }, { at: [0, 3, 0], turn: 0, color: green }] })
    const ones = yield* Node.group("Ones", One), twos = yield* Node.group("Twos", Two)
    yield* ones.spawn()
    yield* twos.spawn()
    yield* Node.process(Effect.suspend(() => gone > 0 ? ones.free() : Effect.void))
    yield* Node.process(Effect.suspend(() => gone > 1 ? twos.free() : Effect.void))
  }))
  yield* ready
  expect([see(0, 2), see(-3, 0)]).toEqual(["ff0000", "00ff00"])
  gone = 1
  yield* handle.tick
  paint()
  expect([see(3, 0), see(0, -3), see(0, 2)]).toEqual(["ff0000", "00ff00", "000000"])
  // An eye that nobody has sees nothing.
  gone = 2
  yield* handle.tick
  paint()
  expect([see(3, 0), see(0, -3)]).toEqual(["000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu looks straight down at a target, and straight up", () => Effect.gen(function*() {
  let gone = false
  const eye = (y: number) => {
    class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
      yield* Node3D.place({ x: 1, y, z: 0 })
      yield* Gpu.look(bay.camera, { ...wide, target: [1, 0, 0] })
    }) }) {}
    return Eye
  }
  const Above = eye(20), Below = eye(-20)
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts: [{ at: [3, 0, 2], turn: 0, color: red }, { at: [1, 0, -2], turn: 0, color: green }] })
    const above = yield* Node.group("Above", Above)
    yield* above.spawn()
    yield* Below.add("Below")
    yield* Node.process(Effect.suspend(() => gone ? above.free() : Effect.void))
  }))
  yield* ready
  // North, along -z, is up from above, and down from below.
  expect([see(2, 2), see(0, -2)]).toEqual(["ff0000", "00ff00"])
  gone = true
  yield* handle.tick
  paint()
  expect([see(2, -2), see(0, 2)]).toEqual(["ff0000", "00ff00"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu lets nodes give something to a picture that is not there right now", () => Effect.gen(function*() {
  let there = false
  const { handle, paint, ready, see } = yield* page(loaded => Effect.gen(function*() {
    const Rain = room(Gpu.show(loaded, { ...fromAll, camera: above(8) }), "Rain"), weather = yield* Node.group("Weather", Rain)
    yield* Gpu.row(bay.posts, { at: [1, 0, 1], color: red })
    yield* Node.process(Effect.suspend(() => there ? weather.spawn() : weather.free()))
  }))
  yield* ready
  expect(see(1, 1)).toBe("000000")
  for (const color of ["ff0000", "000000"]) {
    there = !there
    yield* handle.tick
    paint()
    expect(see(1, 1)).toBe(color)
  }
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows one picture twice, once as nodes look at it and once as the page does", () => Effect.gen(function*() {
  class Eye extends Node.Service<Eye>()("Eye", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 20 })
    yield* Gpu.look(bay.camera, wide)
  }) }) {}
  const posts = [{ at: [1, 0, 0], turn: 0, color: red }] as const
  const { ready, see } = yield* page(loaded => Effect.gen(function*() {
    yield* Gpu.show(loaded, { ...fromAll, posts })
    yield* Gpu.show(loaded, { ...fromAll, posts, camera: above(8, 4) })
    yield* Eye.add("Eye")
  }))
  yield* ready
  expect([see(1, 0), see(-3, 0), see(3, 0)]).toEqual(["ff0000", "ff0000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shows particles where they were born, whatever carries their node, and until it ends", () => Effect.gen(function*() {
  const still = { capacity: 300, lifetime: [1000, 1000], speed: [0, 0], size: [1, 1] } as const
  let at = -3, rate = 0, ends = false
  const { handle, paint, ready, see, canvas } = yield* page(loaded => Effect.gen(function*() {
    class Ship extends Node.Service<Ship>()("Ship", { make: Effect.fnUntraced(function*() {
      const place = yield* Node3D.place({ x: at, y: 0, z: 0, rotation: left })
      yield* Node.process(Effect.suspend(() => place.update(pose => ({ ...pose, x: at }))))
      const smoke = yield* Gpu.particles(bay.posts, { ...still, rate: Effect.sync(() => rate), colors: [red], row: ({ tint, ...at }) => ({ at, turn: 0, color: tint }) })
      yield* smoke.burst(1)
      // As seen from the ship, whose right is ahead.
      yield* smoke.burst(1, { x: 2, y: 0, z: 0 })
      yield* Gpu.row(bay.posts, { color: blue })
    }) }) {}
    const ships = yield* Node.group("Ships", Ship)
    yield* ships.spawn()
    yield* Node.process(Effect.suspend(() => ends ? ships.free() : Effect.void))
    yield* Gpu.show(loaded, { ...fromAll, camera: above(8) })
  }))
  const go = Effect.andThen(handle.tick, Effect.sync(paint))
  yield* ready
  yield* go
  at = 3
  yield* go
  yield* go
  expect([see(-3, 0), see(-3, -2), see(3, 0), see(3, -2)]).toEqual(["ff0000", "ff0000", "0000ff", "000000"])
  // Nothing moves, so nothing is painted.
  const calm = painted(canvas())
  yield* go
  expect(painted(canvas())).toBe(calm)
  // More than the list had room for. They are born where the ship is now.
  at = 0
  yield* go
  rate = 250
  yield* go
  at = 3
  rate = 0
  yield* go
  yield* go
  expect([see(-3, 0), see(0, 0), see(3, 0)]).toEqual(["ff0000", "ff0000", "0000ff"])
  ends = true
  yield* go
  yield* go
  expect([see(-3, 0), see(0, 0), see(3, 0)]).toEqual(["000000", "000000", "000000"])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu says when what a node gives has nowhere to go or does not fit", () => Effect.gen(function*() {
  class Leaning extends Node.Service<Leaning>()("Leaning", { make: Effect.fnUntraced(function*() {
    yield* Node3D.place({ x: 0, y: 0, z: 0, rotation: down })
    yield* Gpu.row(bay.posts, { color: red })
  }) }) {}
  const all = { ...fromAll, camera: above(8) }
  for (const [make, says] of [
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, { ...all, posts: [] }).pipe(Effect.andThen(Gpu.row(bay.posts, { color: red }))), "`posts: Gpu.fromNodes`"],
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Gpu.row(field.dots, { color: red }))), '"dots", and no picture that is loaded has that'],
    // It does not wait for the first particle to say so.
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Gpu.particles(field.dots, {
      capacity: 1, lifetime: [1, 1], speed: [0, 0], size: [1, 1], row: ({ tint, ...at }) => ({ at, color: tint }) })), Effect.asVoid), '"dots", and no picture that is loaded has that'],
    [(loaded: Gpu.Loaded<typeof bay>) => Gpu.show(loaded, all).pipe(Effect.andThen(Leaning.add("Leaning")), Effect.asVoid), 'a row of "posts" leans']
  ] as const) {
    const says_ = yield* page(make).pipe(Effect.flatMap(({ ready }) => ready), Effect.scoped, Effect.exit,
      Effect.map(exit => Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "It goes on"))
    expect(says_).toContain(says)
  }
}).pipe(Effect.provide(services)))

// ---- Devices

it.live("Gpu brings a picture back on a new device after a loss", () => Effect.gen(function*() {
  const opened = devices(), game = yield* play(yardPicture), data = { camera, sun, cubes }
  const before = yield* game.ready(data)
  for (const round of [1, 2]) {
    opened.at(-1)!.destroy()
    yield* Effect.promise(() => opened.at(-1)!.lost)
    expect(apart(before, yield* game.ready(data), 0)).toBe(0)
    expect(opened.length).toBe(round + 1)
  }
  expect(apart(before, game.show({ ...data, cubes: cubes.slice(0, 2) }))).toBeGreaterThan(100)
  expect(game.errors).toEqual([])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu loads a picture although the device is lost in the middle of it", () => Effect.gen(function*() {
  const opened = devices(), { createRenderPipelineAsync } = GPUDevice.prototype
  let left = 1
  vi.spyOn(GPUDevice.prototype, "createRenderPipelineAsync").mockImplementation(function(this: GPUDevice, options) {
    if (options.label?.startsWith("Thing") && left-- > 0) this.destroy()
    return createRenderPipelineAsync.call(this, options)
  })
  yield* Effect.scoped(Effect.gen(function*() {
    yield* Gpu.load(yardPicture)
    // Whoever has loaded a picture can show it at once, so this has waited for the second one.
    expect(opened.length).toBe(2)
  }))
  left = 1
  const game = yield* play(yardPicture)
  expect((yield* game.ready({ camera, sun, cubes })).at(0.5, 0.5)).not.toEqual([0, 0, 0])
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu shares one device between canvases and pictures, and leaves nothing behind", () => Effect.gen(function*() {
  const opened = devices(), all = census(), closed = vi.spyOn(GPUDevice.prototype, "destroy")
  yield* Effect.scoped(Effect.gen(function*() {
    const renderer = Gpu.configure({ pixelRatio: 1 })
    const [one, two] = yield* Effect.all([renderer.load(yardPicture), renderer.load(fieldPicture)], { concurrency: 2 })
    let gone = false
    const dots = [{ at: [0, 0, 0], color: green }] as const, field = Gpu.show(two, { ...calm, camera: above(4), dots })
    class Yard extends Node.Service<Yard>()("Yard", { make: () => Gpu.show(one, { camera, sun, cubes }) }) {}
    class Field extends Node.Service<Field>()("Field", { make: () => field }) {}
    const Left = room(Effect.gen(function*() {
      const yards = yield* Node.group("Yards", Yard)
      yield* yards.spawn()
      yield* Field.add("Field")
      yield* Node.process(Effect.suspend(() => gone ? yards.free() : Effect.void))
    }))
    const Right = room(field, "Other")
    const element = yield* stage, canvases = () => Array.from(element.querySelectorAll("canvas"))
    class Desk extends Node.Service<Desk>()("Desk", { make: Effect.fnUntraced(function*() {
      yield* Left.add("Left")
      yield* Right.add("Right")
    }) }) {}
    const views = [Gpu.surface(Left, { size: screen }), Gpu.surface(Right, { size: [32, 32] })] as const
    const Page = Browser.node(Desk, h => h.div([], h.nodes(...views)))
    const handle = yield* Effect.provide(Browser.attach(Page, element), renderer.layer)
    let shots: readonly Shot[] = []
    yield* presentUntil(handle, () => {
      const all = canvases()
      if (all.length === 2 && all.every(painted)) shots = all.map(Shot.of)
      return shots.length > 0
    })
    // The second picture stands on the first, which shows around it.
    expect([shots[0]!.hex(0.5, 0.5), shots[1]!.hex(0.5, 0.5)]).toEqual(["00ff00", "00ff00"])
    expect(shots[0]!.hex(0.1, 0.9)).not.toBe("000000")
    expect(shots[1]!.hex(0.1, 0.9)).toBe("000000")
    expect(opened.length).toBe(1)
    const both = all.bytes
    gone = true
    yield* handle.tick
    present(handle, 16)
    expect(Shot.of(element.querySelector("canvas")!).hex(0.1, 0.9)).toBe("000000")
    // The map of the sun and the images of the camera have gone with their key.
    expect(both - all.bytes).toBeGreaterThan(256 * 256 * 4 + screen[0] * screen[1] * 8 * 5)
    expect(closed).not.toHaveBeenCalled()
  }))
  expect(closed).toHaveBeenCalledTimes(1)
  expect(all.things).toBe(0)
  expect(all.count.made).toBeGreaterThan(20)
}).pipe(Effect.provide(services)))

it.live("Gpu follows the size of its element", () => Effect.gen(function*() {
  const game = yield* play(fieldPicture, { size: "fill", settings: { pixelRatio: 0.5 } })
  game.element.style.cssText = "position:fixed;left:0;top:0;width:200px;height:100px"
  let night = 0
  // Another number each time, so that there is a picture to look at.
  const data = () => ({ ...calm, night: night += 1e-6, camera: above(4), dots: [{ at: [0, 0, 0], color: green }] }) as const
  yield* game.ready({ ...calm, dots: [] })
  const sized = (width: number, height: number) => Effect.promise(() => vi.waitFor(() => {
    const shot = game.show(data())
    expect([shot.width, shot.height]).toEqual([width, height])
    // The dot is a quarter as high as the picture, whatever its shape.
    expect([shot.hex(0.5, 0.5), shot.hex(0.5, 0.42), shot.hex(0.5, 0.35), shot.hex(0.02, 0.5)]).toEqual(["00ff00", "00ff00", "000000", "000000"])
  }))
  yield* sized(100, 50)
  game.element.style.width = "80px"
  game.element.style.height = "120px"
  yield* sized(40, 60)
}).pipe(Effect.scoped, Effect.provide(services)))

it.live("Gpu measures what a picture costs the card", () => Effect.gen(function*() {
  const slow = Gpu.given({ camera: Gpu.eye(), turns: "u32", other: "f32" })
  const work = Gpu.paint({ name: "work", color: () => Gpu.wgsl`
    var x = ${slow.other}; for (var i = 0u; i < ${slow.turns}; i++) { x = sin(x + 1.); } return vec4f(x);` })
  let cost = 0
  const sample = (ms: number) => { cost = ms }
  const game = yield* play(Gpu.picture({ given: slow, sees: { camera: [] }, show: work }), { settings: { sample } })
  const measure = (turns: number) => Effect.gen(function*() {
    const costs: number[] = []
    for (let i = 0; i < 12; i++) {
      game.show({ camera: null, turns, other: i })
      yield* Effect.sleep("20 millis")
      if (i > 3) costs.push(cost)
    }
    return costs.toSorted((a, b) => a - b)[4]!
  })
  yield* game.ready({ camera: null, turns: 0, other: 0 })
  const quick = yield* measure(0), long = yield* measure(3000)
  expect(quick).toBeGreaterThan(0)
  expect(long).toBeGreaterThan(quick * 3)
}).pipe(Effect.scoped, Effect.provide(services)))
