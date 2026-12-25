import type { Toolkit } from "./gpu.ts"
import { shrink } from "./shrink.ts"
import code from "./shaders/materials.wgsl?raw"

/** The layers of `materials` and `reliefs`. common.wgsl names the first nine, road, land and sea read the others. */
export const layers = [
  "asphalt", "earth", "thatch", "rock", "gravel", "bark", "litter", "cotton", "denim", "streaks", "marks", "waves"
] as const
const size = 1024

/**
 * Surfaces a theme paints itself, by name. Each is the body of a WGSL function of `uv` that returns `stuff(...)`, written
 * like the cases in materials.wgsl. A name from `layers` paints that one anew, any other becomes another layer.
 */
export type Paints = Readonly<Record<string, string>>

/** The layer that each of a theme's own surfaces takes. */
export function own(paints: Paints = {}) {
  let more = layers.length
  return Object.entries(paints).map(([name, code]) => {
    const known = layers.findIndex(layer => layer === name)
    return { name, code, layer: known < 0 ? more++ : known }
  })
}

/**
 * Paint every surface on the device at load. Nothing is downloaded, and a texture keeps far away what noise worked
 * out in each pixel would turn into flicker. Colours are stored with a square root: square them after reading.
 */
export async function materials(kit: Toolkit, paints?: Paints) {
  const { device } = kit
  const themed = own(paints)
  const names = [...layers, ...themed.filter(({ layer }) => layer >= layers.length).map(({ name }) => name)]
  const cases = themed.map(({ code, layer }) => `case ${layer}u: {\n${code}\n}\n`)
  const theirs = `fn own(uv: vec2f) -> Stuff { switch layer { ${cases.join("")}default: { return paint(uv); } } }`
  const target = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING
  const make = (label: string) =>
    device.createTexture({
      label,
      size: [size, size, names.length],
      format: "rgba8unorm",
      mipLevelCount: Math.log2(size) + 1,
      usage: target
    })
  const color = make("materials")
  const relief = make("reliefs")
  const bumps = device.createTexture({ label: "bumps", size: [size, size], format: "rgba16float", usage: target })
  const nothing = kit.layout("materials", [])
  const looking = kit.layout("reliefs", ["texture"])
  const module = kit.shader("materials", code, theirs)
  type Formats = readonly GPUTextureFormat[]
  const pipeline = (layer: number, layout: GPUBindGroupLayout, entryPoint: string, formats: Formats) =>
    device.createRenderPipelineAsync({
      label: `${names[layer]} ${entryPoint}`,
      layout: kit.pipelineLayout(layout),
      vertex: { module, entryPoint: "vs" },
      fragment: { module, entryPoint, constants: { layer }, targets: formats.map(format => ({ format })) }
    })
  const pipelines = await Promise.all(
    names.map((_, layer) =>
      Promise.all([
        pipeline(layer, nothing, "paint_layer", ["rgba8unorm", "rgba16float"]),
        pipeline(layer, looking, "carve", ["rgba8unorm"])
      ])
    )
  )
  const encoder = device.createCommandEncoder({ label: "materials" })
  const seen = kit.group("reliefs", looking, [bumps])
  const draw = (pipeline: GPURenderPipeline, group: GPUBindGroup, views: readonly GPUTextureView[]) => {
    const pass = encoder.beginRenderPass({
      colorAttachments: views.map(view => ({ view, loadOp: "clear", storeOp: "store" }))
    })
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.draw(3)
    pass.end()
  }
  pipelines.forEach(([paint, carve], baseArrayLayer) => {
    const view = (texture: GPUTexture) =>
      texture.createView({ dimension: "2d", baseArrayLayer, arrayLayerCount: 1, mipLevelCount: 1 })
    draw(paint, kit.group("materials", nothing, []), [view(color), bumps.createView()])
    draw(carve, seen, [view(relief)])
  })
  device.queue.submit([encoder.finish()])
  shrink(kit, color)
  shrink(kit, relief)
  bumps.destroy()
  return { color, relief }
}
