import type { Toolkit } from "./gpu.ts"
import bakeCode from "./shaders/bake.wgsl?raw"

/** Draw a texture into its smaller copies, layer by layer. */
export function shrink(kit: Toolkit, texture: GPUTexture, entryPoint: "half" | "soften" = "half") {
  const { device } = kit
  const module = kit.shader("shrink", bakeCode)
  const pipeline = device.createRenderPipeline({
    label: "shrink",
    layout: "auto",
    vertex: { module, entryPoint: "vs" },
    fragment: { module, entryPoint, targets: [{ format: texture.format }] }
  })
  const smoothly = device.createSampler({ magFilter: "linear", minFilter: "linear" })
  const encoder = device.createCommandEncoder({ label: "shrink" })
  for (let layer = 0; layer < texture.depthOrArrayLayers; layer++) {
    for (let level = 1; level < texture.mipLevelCount; level++) {
      const one = (baseMipLevel: number) =>
        texture.createView({ dimension: "2d", baseArrayLayer: layer, arrayLayerCount: 1, baseMipLevel, mipLevelCount: 1 })
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: one(level), loadOp: "clear", storeOp: "store" }]
      })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, kit.group("shrink", pipeline.getBindGroupLayout(0), [one(level - 1), smoothly]))
      pass.draw(3)
      pass.end()
    }
  }
  device.queue.submit([encoder.finish()])
}
