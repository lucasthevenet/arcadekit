import type { Evening } from "../road/courses.ts"
import { constants } from "./code.ts"
import { numbersOf, pixelsOf, type Toolkit } from "./gpu.ts"
import { cross, unit } from "./mesh.ts"
import { shrink } from "./shrink.ts"
import bakeCode from "./shaders/bake.wgsl?raw"
import cloudCode from "./shaders/clouds.wgsl?raw"
import grainCode from "./shaders/grains.wgsl?raw"
import heavenCode from "./shaders/heaven.wgsl?raw"
import aroundCode from "./shaders/around.wgsl?raw"

const colorFormat = "rgba16float"
/** What heaven.wgsl reads, as given.ts names it. */
const lit = `struct Evening {
  sun: vec3f, sun_light: vec4f, zenith: vec4f, horizon: vec4f, glow: vec4f, ground: vec4f
}
@group(0) @binding(0) var<uniform> frame: Evening;
${heavenCode}`
const grains = 64
/** All around by from the horizon to straight up. The upper half of the sky map, but sharper. */
export const cloudSize = [2048, 512] as const
/** The sky map is 512 pixels wide, and each copy of it half as wide as the one before. */
const copies = 7

/** The light of an evening as given.ts declares it. */
export function lightOf({ sun, ...light }: Evening) {
  const aside = unit(cross([0, 1, 0], sun))
  return {
    sun,
    aside,
    over: cross(sun, aside),
    sun_light: [...light.sunlight, light.shafts],
    zenith: [...light.zenith, light.shelter],
    horizon: [...light.horizon, light.haze],
    glow: [...light.glow, light.hazeDepth],
    ground: [...light.ground, light.hazeLevel]
  } as const
}

/**
 * The sky of an evening, painted once: its clouds, a blurred map of all that lies around the road, and the light of that
 * map as nine numbers.
 */
export async function skies(kit: Toolkit, evening: Evening) {
  const { device } = kit
  const { clouds } = evening
  const { sun, sun_light, zenith, horizon, glow, ground } = lightOf(evening)
  const frame = kit.uniform("evening", Float32Array.from([...sun, 0, ...sun_light, ...zenith, ...horizon, ...glow, ...ground]))
  const target = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC
  const endless = device.createSampler({
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
    magFilter: "linear",
    minFilter: "linear"
  })
  const block = device.createTexture({
    label: "grains",
    size: [grains, grains, grains],
    dimension: "3d",
    format: "rgba8unorm",
    usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
  })
  const cloudMap = device.createTexture({ label: "clouds", size: [...cloudSize], format: colorFormat, usage: target })
  const skyMap = device.createTexture({
    label: "sky",
    size: [512, 256],
    format: colorFormat,
    mipLevelCount: copies,
    usage: target
  })
  const skyLight = device.createBuffer({ label: "sky light", size: 9 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })

  const weather = constants({
    TOWARD: clouds.cover[0],
    AWAY: clouds.cover[1],
    BASE: clouds.base,
    DEPTH: clouds.depth,
    SIZE: clouds.size,
    ICE: clouds.ice,
    SEED: clouds.seed
  })
  const full = (label: string, module: GPUShaderModule, entryPoint: string) =>
    device.createRenderPipelineAsync({
      label,
      layout: "auto",
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint, targets: [{ format: colorFormat }] }
    })
  const work = (label: string, module: GPUShaderModule, entryPoint: string) =>
    device.createComputePipelineAsync({ label, layout: "auto", compute: { module, entryPoint } })
  const [fill, paint, bake, gather] = await Promise.all([
    work("grains", kit.shader("grains", grainCode), "fill"),
    full("clouds", kit.shader("clouds", lit, weather, cloudCode), "paint"),
    full("sky bake", kit.shader("sky bake", lit, aroundCode), "bake"),
    work("sky light", kit.shader("sky light", bakeCode), "gather")
  ])

  const group = (pipeline: GPURenderPipeline | GPUComputePipeline, at: number, entries: readonly GPUBindGroupEntry[]) =>
    device.createBindGroup({ label: pipeline.label, layout: pipeline.getBindGroupLayout(at), entries: [...entries] })
  const compute = (
    encoder: GPUCommandEncoder,
    pipeline: GPUComputePipeline,
    size: number,
    ...resources: readonly GPUBindingResource[]
  ) => {
    const pass = encoder.beginComputePass({ label: pipeline.label })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group(pipeline, 0, resources.map((resource, binding) => ({ binding, resource }))))
    pass.dispatchWorkgroups(size, size, size)
    pass.end()
  }
  const draw = (
    encoder: GPUCommandEncoder,
    pipeline: GPURenderPipeline,
    to: GPUTexture,
    own: readonly GPUBindGroupEntry[]
  ) => {
    const view = to.createView({ mipLevelCount: 1 })
    const pass = encoder.beginRenderPass({
      label: pipeline.label,
      colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }]
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group(pipeline, 0, [{ binding: 0, resource: { buffer: frame } }]))
    pass.setBindGroup(1, group(pipeline, 1, own))
    pass.draw(3)
    pass.end()
  }

  const first = device.createCommandEncoder({ label: "sky" })
  compute(first, fill, grains / 4, block.createView())
  draw(first, paint, cloudMap, [
    { binding: 0, resource: block.createView() },
    { binding: 1, resource: endless }
  ])
  draw(first, bake, skyMap, [
    { binding: 0, resource: cloudMap.createView() },
    { binding: 1, resource: endless }
  ])
  device.queue.submit([first.finish()])
  shrink(kit, skyMap, "soften")
  const second = device.createCommandEncoder({ label: "sky light" })
  compute(second, gather, 1, skyMap.createView({ baseMipLevel: 2, mipLevelCount: 1 }), { buffer: skyLight })
  device.queue.submit([second.finish()])
  const [clouded, light, ...around] = await Promise.all([
    pixelsOf(kit, cloudMap),
    numbersOf(kit, skyLight),
    ...Array.from({ length: copies }, (_, level) => pixelsOf(kit, skyMap, 0, level))
  ])
  return {
    clouds: new Uint32Array(clouded),
    /** All copies, one after the other, from the sharpest on. */
    surroundings: new Uint32Array(await new Blob(around).arrayBuffer()),
    light: new Float32Array(light)
  }
}
export type Sky = Awaited<ReturnType<typeof skies>>
