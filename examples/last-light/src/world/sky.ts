import type { Evening } from "../road/courses.ts"
import { constants, type Toolkit } from "./gpu.ts"
import { colorFormat } from "./layer.ts"
import { shrink } from "./shrink.ts"
import bakeCode from "./shaders/bake.wgsl?raw"
import cloudCode from "./shaders/clouds.wgsl?raw"
import commonCode from "./shaders/common.wgsl?raw"
import grainCode from "./shaders/grains.wgsl?raw"
import skyCode from "./shaders/sky.wgsl?raw"

const grains = 64
/** All around by from the horizon to straight up. The upper half of the sky map, but sharper. */
const cloudSize = [2048, 512]

/**
 * The sky of an evening, painted once: its clouds, a blurred map of all that lies around the road, and the light of that
 * map as nine numbers. `frame` is a buffer that already holds the evening.
 */
export async function skies(kit: Toolkit, evening: Evening, frame: GPUBuffer) {
  const { device } = kit
  const { clouds } = evening
  const target = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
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
  const cloudMap = device.createTexture({ label: "clouds", size: cloudSize, format: colorFormat, usage: target })
  const skyMap = device.createTexture({
    label: "sky",
    size: [512, 256],
    format: colorFormat,
    mipLevelCount: 7,
    usage: target
  })
  const skyLight = kit.storage("sky light", 9 * 16)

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
    full("clouds", kit.shader("clouds", commonCode, weather, cloudCode), "paint"),
    full("sky bake", kit.shader("sky bake", commonCode, skyCode), "bake"),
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
  block.destroy()
  return { cloudMap, skyMap, skyLight, endless }
}
