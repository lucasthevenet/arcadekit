import { place } from "../road/road.ts"
import type { Course } from "../road/courses.ts"
import { blueNoise } from "./bluenoise.ts"
import { chase, type Chase } from "./camera.ts"
import { frameData } from "./frame.ts"
import type { Toolkit } from "./gpu.ts"
import { base, colorFormat, depthFormat, type Layer, type Picture, type SunMap } from "./layer.ts"
import { materials } from "./materials.ts"
import { projection, sight, sunlight, type Mat4 } from "./math.ts"
import { add, dot, scale, type Vec } from "./mesh.ts"
import { post } from "./post.ts"
import type { SceneState } from "./scene.ts"
import { landscape } from "./landscape.ts"
import { shrink } from "./shrink.ts"
import bakeCode from "./shaders/bake.wgsl?raw"
import commonCode from "./shaders/common.wgsl?raw"
import skyCode from "./shaders/sky.wgsl?raw"

/** Metres each sun map covers, across the light, up along it, and in depth. */
const reach: Record<Exclude<SunMap, "still">, Vec> = { body: [6, 3.4, 40], near: [44, 24, 160], wide: [170, 90, 420] }
const texels = { body: 2048, near: 2048, wide: 2048, still: 4096 }
const shutter = 1 / 96

function halton(index: number, radix: number) {
  let [f, r, i] = [1, 0, index]
  while (i > 0) {
    f /= radix
    r += f * (i % radix)
    i = Math.floor(i / radix)
  }
  return r
}

/** Everything that draws one course on one device. Another course, or a lost device, means a new engine. */
export async function engine(
  kit: Toolkit,
  course: Course,
  format: GPUTextureFormat,
  progress: (share: number) => void,
  hidden: readonly string[] = []
) {
  const { device } = kit
  const shared = base(kit)
  const { evening } = course
  progress(0.05)

  // ---- light that never changes: the sky as a map, and as nine numbers
  const skyMap = device.createTexture({
    label: "sky",
    size: [512, 256],
    format: colorFormat,
    mipLevelCount: 7,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
  })
  const dither = device.createTexture({ label: "dither", size: [64, 64], format: "r8unorm", usage: 4 | 2 })
  kit.queue.writeTexture({ texture: dither }, blueNoise() as Uint8Array<ArrayBuffer>, { bytesPerRow: 64 }, [64, 64])
  const skyLight = kit.storage("sky light", 9 * 16)
  const clamped = device.createSampler({ magFilter: "linear", minFilter: "linear", mipmapFilter: "linear" })
  const tiled = device.createSampler({
    addressModeU: "repeat",
    addressModeV: "repeat",
    magFilter: "linear",
    minFilter: "linear",
    mipmapFilter: "linear",
    maxAnisotropy: 8
  })
  const stuff = await materials(kit)
  progress(0.3)

  const frame = frameData()
  frame.set("sun_light", ...evening.sunlight, 0)
  frame.set("zenith", ...evening.zenith, evening.clouds)
  frame.set("horizon", ...evening.horizon, evening.haze)
  frame.set("glow", ...evening.glow, evening.hazeDepth)
  frame.set("ground", ...evening.ground, evening.hazeLevel)
  frame.set("sun", ...evening.sun, 0)

  /** The picture and each sun map see the world through a buffer of their own. */
  const views = ["picture", "body", "near", "wide", "still"] as const
  const buffers = Object.fromEntries(
    views.map(name => [name, kit.uniform(`frame ${name}`, frame.data.byteLength)])
  ) as Record<(typeof views)[number], GPUBuffer>

  {
    // The bake reads the same functions as the picture, but cannot bind the map it draws.
    const layout = kit.layout("sky bake", ["uniform"])
    const module = kit.shader("sky bake", commonCode, skyCode)
    const paint = await device.createRenderPipelineAsync({
      label: "sky bake",
      layout: kit.pipelineLayout(layout),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint: "bake", targets: [{ format: colorFormat }] }
    })
    kit.write(buffers.picture, frame.data)
    const encoder = device.createCommandEncoder({ label: "sky bake" })
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        { view: skyMap.createView({ baseMipLevel: 0, mipLevelCount: 1 }), loadOp: "clear", storeOp: "store" }
      ]
    })
    pass.setPipeline(paint)
    pass.setBindGroup(0, kit.group("sky bake", layout, [buffers.picture]))
    pass.draw(3)
    pass.end()
    device.queue.submit([encoder.finish()])
    shrink(kit, skyMap, "soften")

    const gatherLayout = kit.layout("sky light", ["texture", "write"], true)
    const gather = await device.createComputePipelineAsync({
      label: "sky light",
      layout: kit.pipelineLayout(gatherLayout),
      compute: { module: kit.shader("sky light", bakeCode), entryPoint: "gather" }
    })
    const second = device.createCommandEncoder({ label: "sky light" })
    const work = second.beginComputePass()
    work.setPipeline(gather)
    work.setBindGroup(
      0,
      kit.group("sky light", gatherLayout, [skyMap.createView({ baseMipLevel: 2, mipLevelCount: 1 }), skyLight])
    )
    work.dispatchWorkgroups(1)
    work.end()
    device.queue.submit([second.finish()])
  }

  const groups = Object.fromEntries(
    views.map(name => [
      name,
      kit.group(`frame ${name}`, shared.frame, [
        buffers[name],
        skyLight,
        clamped,
        tiled,
        skyMap,
        stuff.color.createView({ dimension: "2d-array" }),
        stuff.relief.createView({ dimension: "2d-array" }),
        dither
      ])
    ])
  ) as Record<(typeof views)[number], GPUBindGroup>

  // ---- the sun's depth maps
  const depthMap = (label: string, size: number, layers = 1) =>
    device.createTexture({
      label,
      size: [size, size, layers],
      format: depthFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    })
  const bodyMap = depthMap("sun body", texels.body)
  const worldMaps = depthMap("sun world", texels.near, 2)
  const stillMap = depthMap("sun still", texels.still)
  const mapViews: Record<SunMap, GPUTextureView> = {
    body: bodyMap.createView(),
    near: worldMaps.createView({ dimension: "2d", baseArrayLayer: 0, arrayLayerCount: 1 }),
    wide: worldMaps.createView({ dimension: "2d", baseArrayLayer: 1, arrayLayerCount: 1 }),
    still: stillMap.createView()
  }
  const maps = kit.group("sun", shared.maps, [
    device.createSampler({ compare: "less-equal", magFilter: "linear", minFilter: "linear" }),
    mapViews.body,
    worldMaps.createView({ dimension: "2d-array" }),
    mapViews.still
  ])

  progress(0.35)
  const world = await landscape(shared, course, share => progress(0.35 + 0.5 * share), hidden)
  const layers: readonly Layer[] = world.layers
  const sky = await shared.scene({ label: "sky", code: skyCode, depth: { write: false } })
  const finish = await post(shared, format)
  const camera: Chase = chase()
  progress(0.92)

  // The land, the trees and everything else that stands still throws its shade once, over the whole course.
  const box = bounds(course)
  const stillMatrix = sunlight(evening.sun, box.center, box.size, texels.still)
  frame.matrix("sun_still", stillMatrix)
  {
    frame.matrix("clip", stillMatrix)
    kit.write(buffers.still, frame.data)
    const encoder = device.createCommandEncoder({ label: "still shade" })
    cast(encoder, "still")
    device.queue.submit([encoder.finish()])
  }

  let last: { readonly steady: Mat4; readonly time: number; readonly ride: string } | undefined
  let count = 0
  let clock = 0

  function cast(encoder: GPUCommandEncoder, map: SunMap) {
    const pass = encoder.beginRenderPass({
      label: `sun ${map}`,
      colorAttachments: [],
      depthStencilAttachment: { view: mapViews[map], depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" }
    })
    pass.setBindGroup(0, groups[map])
    pass.setBindGroup(1, shared.nothing)
    for (const layer of layers) layer.cast?.(pass, map)
    pass.end()
  }

  /** `width` and `height` are the pixels shown, and `share` how many of them along each side are drawn. */
  function draw(context: GPUCanvasContext, state: SceneState, time: number, width: number, height: number, share: number) {
    const cut = last === undefined || last.ride !== state.ride || time - last.time > 0.5 || time < last.time
    // A picture that comes late must not hand cloth and smoke one huge step.
    const real = cut ? 1 / 60 : Math.min(0.1, Math.max(1e-4, time - last!.time))
    const dt = real * state.pace
    clock += dt
    const { road } = course
    const targets = finish.resize(width, height, share)

    const riders = world.riders.update(state, dt, cut)
    const lens = camera.follow(course, state, riders.fallen, dt, cut, width / height)
    const jitter = [
      ((halton((count % 16) + 1, 2) - 0.5) * 2) / targets.width,
      ((halton((count % 16) + 1, 3) - 0.5) * 2) / targets.height
    ] as const
    const steady = projection(lens)
    const player = place(road, state.player.s, state.player.u)
    const { forward, right, up, spread, eye } = lens

    frame.matrix("clip", projection(lens, jitter))
    frame.matrix("steady", steady)
    frame.matrix("before", cut ? steady : last!.steady)
    frame.set("eye", ...eye, clock)
    frame.set("right", ...scale(right, spread[0]), (2 * spread[0]) / targets.width)
    frame.set("up", ...scale(up, spread[1]), cut ? -1 : dt)
    frame.set("forward", ...forward, cut ? 0 : Math.min(4, (shutter * state.pace) / Math.max(dt, 1e-4)))
    frame.set("size", targets.width, targets.height, 1 / targets.width, 1 / targets.height)
    frame.set("sun", ...evening.sun, count % 64)
    const gust = 0.5 + 0.5 * Math.sin(clock * 0.61) * Math.sin(clock * 1.13 + 1)
    frame.set("wind", 0.8, 0.6, 7.5, gust)

    const way = (s: number): Vec => {
      const p = road.at(s)
      return [Math.sin(p.heading), -p.grade, -Math.cos(p.heading)]
    }
    frame.set("player", ...player, state.player.v)
    frame.set("player_way", ...way(state.player.s), state.player.slide * state.player.side)
    const other = state.rival
    frame.set("rival", ...(other ? place(road, other.s, other.u) : ([0, -1e4, 0] as const)), other?.v ?? 0)
    frame.set("rival_way", ...way(other?.s ?? 0), other ? other.slide * other.side : 0)
    frame.fill("bars", riders.bars)
    const cars = new Float32Array(32)
    state.cars.slice(0, 4).forEach((car, i) => {
      const heading = scale(way(car.s), car.direction)
      cars.set([...place(road, car.s, car.u), 1, ...heading, car.v], i * 8)
    })
    frame.fill("cars", cars)

    // The maps sit a little ahead of the rider, where the camera looks.
    const ahead = (metres: number): Vec => {
      const p = road.at(state.player.s + metres)
      return [p.x, p.y, p.z]
    }
    const centers = { body: riders.center, near: add(ahead(9), [0, 2, 0]), wide: add(ahead(52), [0, 8, 0]) }
    const matrices = {
      body: sunlight(evening.sun, centers.body, reach.body, texels.body),
      near: sunlight(evening.sun, centers.near, reach.near, texels.near),
      wide: sunlight(evening.sun, centers.wide, reach.wide, texels.wide)
    }
    frame.matrix("sun_body", matrices.body)
    frame.matrix("sun_near", matrices.near)
    frame.matrix("sun_wide", matrices.wide)

    const picture: Picture = {
      state,
      time: clock,
      dt,
      cut,
      lens,
      player,
      sees: sight(lens),
      casts: (map, x, y, z, radius) => map === "still" || touches(matrices[map], reach[map], [x, y, z], radius)
    }
    for (const layer of layers) layer.prepare?.(picture)

    kit.write(buffers.picture, frame.data)
    for (const map of ["body", "near", "wide"] as const) {
      frame.matrix("clip", matrices[map])
      kit.write(buffers[map], frame.data)
    }

    const encoder = device.createCommandEncoder({ label: "picture" })
    const work = encoder.beginComputePass({ label: "bodies" })
    for (const layer of layers) layer.compute?.(work)
    work.end()
    for (const map of ["wide", "near", "body"] as const) cast(encoder, map)

    const pass = encoder.beginRenderPass({
      label: "world",
      colorAttachments: [
        { view: targets.color, clearValue: [0, 0, 0, 1], loadOp: "clear", storeOp: "store" },
        { view: targets.motion, clearValue: [0, 0, 0, 0], loadOp: "clear", storeOp: "store" }
      ],
      depthStencilAttachment: { view: targets.depth, depthClearValue: 0, depthLoadOp: "clear", depthStoreOp: "store" }
    })
    pass.setBindGroup(0, groups.picture)
    pass.setBindGroup(1, shared.nothing)
    pass.setBindGroup(2, maps)
    for (const layer of layers) layer.solid?.(pass)
    pass.setBindGroup(1, shared.nothing)
    pass.setPipeline(sky)
    pass.draw(3)
    pass.end()
    finish.air(encoder, groups.picture, maps)

    // Smoke fades out where it meets the world, so this pass can read the depth it is tested against.
    const clear = encoder.beginRenderPass({
      label: "clear",
      colorAttachments: [
        { view: targets.color, loadOp: "load", storeOp: "store" },
        { view: targets.motion, loadOp: "load", storeOp: "store" }
      ],
      depthStencilAttachment: { view: targets.depth, depthReadOnly: true }
    })
    clear.setBindGroup(0, groups.picture)
    clear.setBindGroup(1, shared.nothing)
    clear.setBindGroup(2, maps)
    clear.setBindGroup(3, targets.behind)
    for (const layer of layers) layer.clear?.(clear)
    clear.end()

    finish.finish(encoder, groups.picture, maps, context.getCurrentTexture().createView())
    device.queue.submit([encoder.finish()])
    last = { steady, time, ride: state.ride }
    count++
  }

  // Compile and draw once before anybody looks.
  await device.queue.onSubmittedWorkDone()
  progress(1)
  return { draw, course }
}
export type Engine = Awaited<ReturnType<typeof engine>>

/** A box that holds the road and enough land around it to throw shade on it. */
function bounds({ road }: Course) {
  const low = [Infinity, Infinity, Infinity]
  const high = [-Infinity, -Infinity, -Infinity]
  for (let s = 0; s < road.length; s += 5) {
    const p = road.at(s)
    ;[p.x, p.y, p.z].forEach((n, i) => {
      low[i] = Math.min(low[i]!, n)
      high[i] = Math.max(high[i]!, n)
    })
  }
  const center = low.map((n, i) => (n + high[i]!) / 2) as unknown as Vec
  const across = Math.hypot(high[0]! - low[0]!, high[2]! - low[2]!) + 240
  return { center, size: [across, high[1]! - low[1]! + across * 0.13 + 80, across + 600] as Vec }
}

function touches(matrix: Mat4, size: Vec, p: Vec, radius: number) {
  const at = (row: number) => dot([matrix[row]!, matrix[row + 4]!, matrix[row + 8]!], p) + matrix[row + 12]!
  return (
    Math.abs(at(0)) < 1 + (2 * radius) / size[0] &&
    Math.abs(at(1)) < 1 + (2 * radius) / size[1] &&
    Math.abs(at(2) - 0.5) < 0.5 + radius / size[2]
  )
}

