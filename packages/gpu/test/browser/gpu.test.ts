/** Pictures of `@arcadekit/gpu`, read back as pixels from a real WebGPU device. */
import { expect, it, vi } from "@effect/vitest"
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Mat4, Vec3 } from "arcadekit/math"
import { Gpu } from "@arcadekit/gpu"
import { present, presentUntil, services, stage } from "../../../arcadekit/test/surfaces.ts"
import {
  above, apart, bitmap, blue, census, devices, green, hex, painted, play, red,
  room, screen, Shot, usage, white, yard, fieldPicture, crowd, calm
} from "./gpu-pictures.ts"
import { guard } from "../../../arcadekit/test/browser/guard.ts"

guard()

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
  draw(pipeline(true), uniform(Mat4.multiply(
    Mat4.perspective(lens.projection.fov, screen[0] / screen[1], lens.near, lens.far), Mat4.lookAt(lens.eye, lens.target, lens.up)
  )), [{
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

it.live("Gpu draws rows with meshes of their own on a card without `indirect-first-instance`", () => Effect.gen(function*() {
  vi.spyOn(GPUAdapter.prototype, "features", "get").mockReturnValue(new Set() as never)
  const opened = devices(), solid = { position: "vec3f" } as const
  const land = Gpu.given({
    camera: Gpu.eye({ edges: "hard" }), sun: Gpu.eye({ size: [1024, 1024] }),
    tiles: Gpu.list({ at: "vec3f", color: "color", form: Gpu.mesh(solid) }), panes: Gpu.list({ at: "vec3f" })
  })
  const fields = { each: land.tiles, shape: "form" } as const
  const tile = Gpu.thing({ ...fields, color: ({ each }) => Gpu.wgsl`${each.color}` })
  const light = Gpu.thing({ ...fields, blend: "add", color: ({ each }) => Gpu.wgsl`vec4f(${each.color}, 1.)` })
  // It covers nothing, but what stands beside it has to be sorted.
  const pane = Gpu.thing({ each: land.panes, shape: Gpu.box(), blend: "over", color: () => Gpu.wgsl`vec4f(0.)` })
  // White where the sun shines, and black below a tile.
  const ground = Gpu.thing({
    shape: Gpu.box([40, 0.1, 40]), corner: ({ place, mesh }) => Gpu.wgsl`${place}(${mesh.position}) - vec3f(0., 5., 0.)`, moves: 5,
    color: ({ at, normal }) => Gpu.wgsl`vec3f(${land.sun.lit}(${at}, ${normal}))`
  })
  /** A square, or only its left or right half. */
  const form = (from: number, to: number): Gpu.MeshData<typeof solid> => ({
    position: Float32Array.of(from, 0, -0.5, from, 0, 0.5, to, 0, 0.5, to, 0, -0.5), indices: Uint32Array.of(0, 1, 2, 0, 2, 3)
  })
  const colors = [red, green, blue], forms = [form(-0.5, 0), form(0, 0.5), form(-0.5, 0.5)]
  const tiles = colors.map((color, i) => ({ id: i, at: [i * 2 - 2, 0, 0] as const, color, form: forms[i]! }))
  const sun = { sun: [0, 1, 0], around: [0, 0, 0], reach: 12 } as const
  for (const [sees, seen] of [
    [[tile], colors.map(hex)], [[light], colors.map(hex)], [[light, pane], colors.map(hex)], [[ground], ["000000", "000000", "000000"]]
  ] as const) {
    const game = yield* play(Gpu.picture({ given: land, sees: { camera: [...sees], sun: [tile] }, show: land.camera }))
    const shot = yield* game.ready({ camera: above(8), sun, tiles, panes: [{ at: [0, 1, 0] }] })
    // In the middle of the half that each one has, and of the other half.
    const at = (x: number) => shot.hex(0.5 + x / 12, 0.5), empty = sees[0] === ground ? "ffffff" : "000000"
    expect([at(-2.25), at(0.25), at(1.75), at(2.25)]).toEqual([seen[0], seen[1], seen[2], seen[2]])
    expect([at(-1.75), at(-0.25)]).toEqual([empty, empty])
    expect(game.errors).toEqual([])
  }
  for (const { features } of opened) expect(features.has("indirect-first-instance")).toBe(false)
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
    const views = [Browser.surface(Left, { size: screen }), Browser.surface(Right, { size: [32, 32] })] as const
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
  const sample = (ms: number) => { cost = ms }, opened = devices()
  const game = yield* play(Gpu.picture({ given: slow, sees: { camera: [] }, show: work }), { settings: { sample } })
  const measure = (turns: number) => Effect.gen(function*() {
    const costs: number[] = []
    for (let i = 0; i < 12; i++) {
      game.draw({ camera: null, turns, other: i })
      // A picture tells what the last one cost that is done, so a slow card has to get there first.
      yield* Effect.promise(() => opened[0]!.queue.onSubmittedWorkDone())
      yield* Effect.sleep("20 millis")
      if (i > 3) costs.push(cost)
    }
    return costs.toSorted((a, b) => a - b)[4]!
  })
  yield* game.ready({ camera: null, turns: 0, other: 0 })
  const quick = yield* measure(0), long = yield* measure(12_000)
  expect(quick).toBeGreaterThan(0)
  expect(long).toBeGreaterThan(quick * 3)
}).pipe(Effect.scoped, Effect.provide(services)))
