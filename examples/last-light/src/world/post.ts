import { colorFormat, depthFormat, type Base, type Picture } from "./layer.ts"
import commonCode from "./shaders/common.wgsl?raw"
import code from "./shaders/post.wgsl?raw"
import sunCode from "./shaders/sun.wgsl?raw"

export interface Targets {
  readonly width: number
  readonly height: number
  readonly color: GPUTextureView
  readonly motion: GPUTextureView
  readonly depth: GPUTextureView
}

/** Turn the drawn world into the picture on the screen. */
export async function post(base: Base, format: GPUTextureFormat) {
  const { kit } = base
  const { device } = kit
  const own = kit.layout("post", ["texture", "texture", "texture", "depth"])
  const make = (label: string, entryPoint: string, target: GPUTextureFormat) => {
    const module = kit.shader(label, commonCode, sunCode, code)
    return device.createRenderPipelineAsync({
      label,
      layout: kit.pipelineLayout(base.frame, own, base.maps),
      vertex: { module, entryPoint: "full" },
      fragment: { module, entryPoint, targets: [{ format: target }] }
    })
  }
  const [settle, show] = await Promise.all([make("settle", "settle", colorFormat), make("show", "show", format)])

  let made: (Targets & { readonly all: readonly GPUTexture[]; readonly groups: readonly GPUBindGroup[][] }) | undefined
  let shown = [0, 0]
  let flip = 0

  function resize(width: number, height: number, share: number): Targets {
    const w = Math.max(2, Math.round(width * share))
    const h = Math.max(2, Math.round(height * share))
    if (made && made.width === w && made.height === h && shown[0] === width && shown[1] === height) return made
    for (const texture of made?.all ?? []) texture.destroy()
    shown = [width, height]
    const texture = (label: string, kind: GPUTextureFormat = colorFormat) =>
      device.createTexture({ label, size: [w, h], format: kind, usage: 16 | 4 })
    const color = texture("color")
    const motion = texture("motion")
    const depth = texture("depth", depthFormat)
    const past = [texture("past 0"), texture("past 1")] as const
    const group = (first: GPUTexture, other: GPUTexture) => kit.group("post", own, [first, motion, other, depth])
    made = {
      width: w,
      height: h,
      color: color.createView(),
      motion: motion.createView(),
      depth: depth.createView(),
      all: [color, motion, depth, ...past],
      groups: [
        [group(color, past[1]), group(past[0], past[1])],
        [group(color, past[0]), group(past[1], past[0])]
      ]
    }
    return made
  }

  function encode(encoder: GPUCommandEncoder, frame: GPUBindGroup, maps: GPUBindGroup, _picture: Picture, screen: GPUTextureView) {
    const { groups, all } = made!
    const run = (pipeline: GPURenderPipeline, group: GPUBindGroup, view: GPUTextureView) => {
      const pass = encoder.beginRenderPass({ colorAttachments: [{ view, loadOp: "clear", storeOp: "store" }] })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, frame)
      pass.setBindGroup(1, group)
      pass.setBindGroup(2, maps)
      pass.draw(3)
      pass.end()
    }
    run(settle, groups[flip]![0]!, all[3 + flip]!.createView())
    run(show, groups[flip]![1]!, screen)
    flip = 1 - flip
  }
  return { resize, encode }
}
