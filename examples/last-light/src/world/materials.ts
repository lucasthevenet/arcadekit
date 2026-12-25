import type { Toolkit } from "./gpu.ts"
import { shrink } from "./shrink.ts"
import code from "./shaders/materials.wgsl?raw"

/** The layers of `materials` and `reliefs`, in the order common.wgsl names them. */
export const layers = ["asphalt", "earth", "thatch", "rock", "gravel", "bark", "litter", "cotton", "denim"] as const
const size = 1024

/**
 * Paint every surface on the device at load. Nothing is downloaded, and a texture keeps far away what noise worked
 * out in each pixel would turn into flicker. Colours are stored with a square root: square them after reading.
 */
export async function materials(kit: Toolkit) {
  const { device } = kit
  const make = (label: string) =>
    device.createTexture({
      label,
      size: [size, size, layers.length],
      format: "rgba8unorm",
      mipLevelCount: Math.log2(size) + 1,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
    })
  const color = make("materials")
  const relief = make("reliefs")
  const own = kit.layout("materials", ["uniform"])
  const module = kit.shader("materials", code)
  const pipeline = await device.createRenderPipelineAsync({
    label: "materials",
    layout: kit.pipelineLayout(own),
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint: "fs", targets: [{ format: "rgba8unorm" }, { format: "rgba8unorm" }] }
  })
  const encoder = device.createCommandEncoder({ label: "materials" })
  layers.forEach((_, index) => {
    const view = (texture: GPUTexture) =>
      texture.createView({ dimension: "2d", baseArrayLayer: index, arrayLayerCount: 1, mipLevelCount: 1 })
    const pass = encoder.beginRenderPass({
      colorAttachments: [color, relief].map(texture => ({ view: view(texture), loadOp: "clear", storeOp: "store" }))
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, kit.group("materials", own, [kit.uniform("layer", new Uint32Array([index, 0, 0, 0]))]))
    pass.draw(3)
    pass.end()
  })
  device.queue.submit([encoder.finish()])
  shrink(kit, color)
  shrink(kit, relief)
  return { color, relief }
}
