import type { Resource, Slot } from "./gpu.ts"
import { colorFormat, depthFormat, type Base } from "./layer.ts"
import airCode from "./shaders/air.wgsl?raw"
import commonCode from "./shaders/common.wgsl?raw"
import layCode from "./shaders/post-air.wgsl?raw"
import blurCode from "./shaders/post-blur.wgsl?raw"
import glowCode from "./shaders/post-glow.wgsl?raw"
import settleCode from "./shaders/post-settle.wgsl?raw"
import showCode from "./shaders/post-show.wgsl?raw"
import code from "./shaders/post.wgsl?raw"
import sunCode from "./shaders/sun.wgsl?raw"

export interface Targets {
  readonly width: number
  readonly height: number
  readonly color: GPUTextureView
  readonly motion: GPUTextureView
  readonly depth: GPUTextureView
  /** Group 3 of the pass that draws what lets light through: the depth of everything behind it. */
  readonly behind: GPUBindGroup
}
/** The layout of that group, for a pipeline that wants to read it. */
export const behind: readonly Slot[] = ["depth"]

interface Step {
  readonly label: string
  readonly pipeline: GPURenderPipeline
  readonly group: GPUBindGroup
  readonly view: GPUTextureView
  readonly over?: boolean
}
/** Halvings of the picture that make its glow. */
const halvings = 6
/** How much of each halving is the wider glow below it. */
const spread = 0.64

/** Turn the drawn world into the picture on the screen. */
export async function post(base: Base, format: GPUTextureFormat) {
  const { kit } = base
  const { device } = kit
  const glowFormat = device.features.has("rg11b10ufloat-renderable") ? "rg11b10ufloat" : colorFormat
  const pair: GPUTextureFormat = "rg16float"
  const slots = {
    air: ["depth", "texture", "texture", "texture"],
    settle: ["texture", "texture", "depth", "texture"],
    blur: ["texture", "texture", "depth", "texture"],
    glow: ["texture", "depth", "texture"],
    show: ["texture", "texture", "texture"]
  } as const satisfies Record<string, readonly Slot[]>
  type Kind = keyof typeof slots
  const codes: Record<Kind, string> = { air: layCode, settle: settleCode, blur: blurCode, glow: glowCode, show: showCode }
  const kinds = Object.keys(slots) as Kind[]
  const layouts = Object.fromEntries(
    kinds.map(kind => [kind, kit.layout(`post ${kind}`, slots[kind])])
  ) as Record<Kind, GPUBindGroupLayout>
  const modules = Object.fromEntries(
    kinds.map(kind => [kind, kit.shader(`post ${kind}`, commonCode, sunCode, airCode, code, codes[kind])])
  ) as Record<Kind, GPUShaderModule>
  const make = (kind: Kind, entryPoint: string, target: GPUTextureFormat, blend?: GPUBlendState) =>
    device.createRenderPipelineAsync({
      label: entryPoint,
      layout: kit.pipelineLayout(base.frame, layouts[kind], base.maps),
      vertex: { module: modules[kind], entryPoint: "full" },
      fragment: { module: modules[kind], entryPoint, targets: [{ format: target, ...(blend && { blend }) }] }
    })
  const pipelines = await Promise.all([
    make("air", "crevice", pair),
    make("air", "march", colorFormat),
    make("air", "lay", colorFormat, {
      color: { srcFactor: "one", dstFactor: "src-alpha" },
      alpha: { srcFactor: "zero", dstFactor: "one" }
    }),
    make("settle", "settle", colorFormat),
    make("blur", "drag", colorFormat),
    make("blur", "longest", pair),
    make("blur", "around", pair),
    make("blur", "gather", colorFormat),
    make("blur", "mend", colorFormat),
    make("glow", "first", glowFormat),
    make("glow", "shrink", glowFormat),
    make("glow", "widen", glowFormat, {
      color: { srcFactor: "constant", dstFactor: "one-minus-constant" },
      alpha: { srcFactor: "one", dstFactor: "zero" }
    }),
    make("glow", "adapt", colorFormat),
    make("show", "show", format)
  ])
  const [crevice, march, lay, settle, drag, longest, around, gather, mend, first, shrink, widen, adapt, show] = pipelines

  const texture = (label: string, width: number, height: number, kind: GPUTextureFormat = colorFormat) =>
    device.createTexture({ label, size: [Math.max(1, width), Math.max(1, height)], format: kind, usage: 16 | 4 })
  const blank = texture("blank", 1, 1)
  const depthLayout = kit.layout("behind", behind)
  // One pixel each, so the eye keeps its state when the window changes.
  const eyes = [texture("eye 0", 1, 1), texture("eye 1", 1, 1)] as const

  let screen: ReturnType<typeof screenful> | undefined
  let made: ReturnType<typeof build> | undefined
  let flip = 0

  function shelf() {
    const all: GPUTexture[] = []
    const keep = (...args: Parameters<typeof texture>) => {
      const one = texture(...args)
      all.push(one)
      return one
    }
    return { all, keep }
  }

  /** What is as large as the screen. It outlives a change of `share`, and with it the memory of earlier pictures. */
  function screenful(width: number, height: number) {
    const { all, keep } = shelf()
    return {
      width,
      height,
      all,
      past: [keep("past 0", width, height), keep("past 1", width, height)] as const,
      streaked: keep("streaked", width, height),
      mended: keep("mended", width, height),
      glow: Array.from({ length: halvings }, (_, i) => keep(`glow ${i}`, width >> (i + 1), height >> (i + 1), glowFormat))
    }
  }

  function build({ width, height, past, streaked, mended, glow }: ReturnType<typeof screenful>, share: number) {
    const [w, h] = [Math.max(2, Math.round(width * share)), Math.max(2, Math.round(height * share))]
    const { all, keep } = shelf()
    const color = keep("color", w, h)
    const motion = keep("motion", w, h)
    const depth = keep("depth", w, h, depthFormat)
    const corners = keep("corners", Math.ceil(w / 2), Math.ceil(h / 2), pair)
    const shafts = keep("shafts", Math.ceil(w / 4), Math.ceil(h / 4))
    const flow = keep("flow", w, h)
    const side = Math.max(8, Math.ceil(h / 45)) // as in post-blur.wgsl
    const tile = (label: string) => keep(label, Math.ceil(w / side), Math.ceil(h / side), pair)
    const tiles = [tile("tiles 0"), tile("tiles 1")] as const

    const step = (pipeline: GPURenderPipeline, kind: Kind, to: GPUTexture, from: readonly Resource[], over = false) => {
      const { label } = pipeline
      return { label, pipeline, group: kit.group(label, layouts[kind], from), view: to.createView(), over } satisfies Step
    }
    const smallest = glow[halvings - 1]!
    return {
      share,
      all,
      targets: {
        width: w,
        height: h,
        color: color.createView(),
        motion: motion.createView(),
        depth: depth.createView(),
        behind: kit.group("behind", depthLayout, [depth])
      } satisfies Targets,
      air: [
        step(crevice, "air", corners, [depth, motion, blank, blank]),
        step(march, "air", shafts, [depth, motion, blank, blank]),
        step(lay, "air", color, [depth, motion, corners, shafts], true)
      ],
      // Two pictures take turns to be the memory of the other.
      rest: [0, 1].map(now => [
        step(settle, "settle", past[now]!, [color, motion, depth, past[1 - now]!]),
        step(drag, "blur", flow, [blank, motion, depth, blank]),
        step(longest, "blur", tiles[0], [blank, flow, depth, blank]),
        step(around, "blur", tiles[1], [blank, flow, depth, tiles[0]]),
        step(gather, "blur", streaked, [past[now]!, flow, depth, tiles[1]]),
        step(mend, "blur", mended, [streaked, flow, depth, tiles[1]]),
        ...glow.map((to, i) => step(i ? shrink : first, "glow", to, [i ? glow[i - 1]! : mended, depth, blank])),
        step(adapt, "glow", eyes[now]!, [smallest, depth, eyes[1 - now]!]),
        ...glow.slice(0, -1).map((_, i) => {
          const to = halvings - 2 - i
          return step(widen, "glow", glow[to]!, [glow[to + 1]!, depth, blank], true)
        })
      ]),
      last: [0, 1].map(now => kit.group("show", layouts.show, [mended, glow[0]!, eyes[now]!]))
    }
  }

  /** `width` and `height` are the pixels shown. Fewer may be drawn: the memory of earlier pictures fills in the rest. */
  function resize(width: number, height: number, share: number): Targets {
    if (screen?.width !== width || screen.height !== height) {
      for (const one of screen?.all ?? []) one.destroy()
      screen = screenful(width, height)
    } else if (made?.share === share) return made.targets
    for (const one of made?.all ?? []) one.destroy()
    made = build(screen, share)
    return made.targets
  }

  function run(encoder: GPUCommandEncoder, steps: readonly Step[], frame: GPUBindGroup, maps: GPUBindGroup) {
    for (const { label, pipeline, group, view, over } of steps) {
      const into: GPURenderPassColorAttachment = { view, loadOp: over ? "load" : "clear", storeOp: "store" }
      const pass = encoder.beginRenderPass({ label, colorAttachments: [into] })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, frame)
      pass.setBindGroup(1, group)
      pass.setBindGroup(2, maps)
      pass.setBlendConstant([spread, spread, spread, 1])
      pass.draw(3)
      pass.end()
    }
  }

  return {
    resize,
    /** Shade the corners and light the air of what has been drawn so far. */
    air: (encoder: GPUCommandEncoder, frame: GPUBindGroup, maps: GPUBindGroup) => run(encoder, made!.air, frame, maps),
    finish(encoder: GPUCommandEncoder, frame: GPUBindGroup, maps: GPUBindGroup, screen: GPUTextureView) {
      run(encoder, made!.rest[flip]!, frame, maps)
      run(encoder, [{ label: "show", pipeline: show, group: made!.last[flip]!, view: screen }], frame, maps)
      flip = 1 - flip
    }
  }
}
