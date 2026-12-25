import type { Toolkit } from "./gpu.ts"
import type { Lens } from "./math.ts"
import type { Vec } from "./mesh.ts"
import type { SceneState } from "./scene.ts"
import common from "./shaders/common.wgsl?raw"
import sun from "./shaders/sun.wgsl?raw"

export const colorFormat = "rgba16float"
export const depthFormat = "depth32float"

/** The sun's depth maps. `still` is drawn once for a course, the others for every picture. */
export type SunMap = "body" | "near" | "wide" | "still"

export interface Picture {
  readonly state: SceneState
  /** Seconds since the page opened, and since the last picture. `cut` drops every memory of that picture. */
  readonly time: number
  readonly dt: number
  readonly cut: boolean
  readonly lens: Lens
  /** Where the player's board meets the road. */
  readonly player: Vec
  /** The middle of the player's body from the moment it falls. */
  readonly fallen: Vec | null
  /** Whether a ball touches the camera's picture, or the box a sun map covers. */
  readonly sees: (x: number, y: number, z: number, radius: number) => boolean
  readonly casts: (map: SunMap, x: number, y: number, z: number, radius: number) => boolean
}

/** One kind of thing in the world. A layer owns its buffers and pipelines, and the engine decides when each pass runs. */
export interface Layer {
  /** Upload what changed. Runs before any pass is recorded. */
  readonly prepare?: (picture: Picture) => void
  /** Group 0 is bound here too, for a pipeline whose layout begins with `base.frame`. */
  readonly compute?: (pass: GPUComputePassEncoder) => void
  /** Draw depth as the sun sees it. Group 0 is already bound. */
  readonly cast?: (pass: GPURenderPassEncoder, map: SunMap) => void
  /** Draw what hides the things behind it. Groups 0 and 2 are already bound. */
  readonly solid?: (pass: GPURenderPassEncoder) => void
  /** Draw what lets light through, after the sky. */
  readonly clear?: (pass: GPURenderPassEncoder) => void
}

export interface PipelineOptions {
  readonly label: string
  /** WGSL that follows common.wgsl and sun.wgsl. */
  readonly code: string
  /** Group 1. Leave it out when the shader reads nothing of its own. */
  readonly own?: GPUBindGroupLayout
  readonly buffers?: readonly GPUVertexBufferLayout[]
  readonly vertex?: string
  readonly fragment?: string
  readonly cull?: GPUCullMode
  readonly topology?: GPUPrimitiveTopology
  /** Blend the colour over the picture (premultiplied), and leave depth and motion alone. */
  readonly blend?: GPUBlendState
  readonly depth?: { readonly write?: boolean; readonly compare?: GPUCompareFunction }
}

/** What every layer builds on. */
export function base(kit: Toolkit) {
  const { device } = kit
  const frame = kit.layout(
    "frame",
    ["uniform", "read", "sampler", "sampler", "texture", "array", "array", "unfiltered"],
    "too"
  )
  const maps = kit.layout("sun", ["comparison", "depth", "depth-array", "depth"])
  const none = kit.layout("none", [])
  const modules = new Map<string, GPUShaderModule>()
  const module = (label: string, code: string) => {
    let made = modules.get(code)
    if (!made) modules.set(code, (made = kit.shader(label, common, sun, code)))
    return made
  }

  /** A pipeline for the picture itself. */
  function scene(options: PipelineOptions): Promise<GPURenderPipeline> {
    const { label, code, own = none, buffers = [], vertex = "vs", fragment = "fs", blend, depth = {} } = options
    const shader = module(label, code)
    return device.createRenderPipelineAsync({
      label,
      layout: kit.pipelineLayout(frame, own, maps),
      vertex: { module: shader, entryPoint: vertex, buffers: [...buffers] },
      fragment: {
        module: shader,
        entryPoint: fragment,
        targets: [
          { format: colorFormat, ...(blend && { blend }) },
          { format: colorFormat, writeMask: blend ? 0 : 15 }
        ]
      },
      primitive: { topology: options.topology ?? "triangle-list", cullMode: options.cull ?? "back" },
      depthStencil: {
        format: depthFormat,
        depthWriteEnabled: depth.write ?? !blend,
        depthCompare: depth.compare ?? "greater-equal"
      }
    })
  }

  /** A pipeline for the sun's maps. Without a `fragment` it writes depth alone. */
  function shade(options: PipelineOptions): Promise<GPURenderPipeline> {
    const { label, code, own = none, buffers = [], vertex = "shade", fragment } = options
    const shader = module(label, code)
    return device.createRenderPipelineAsync({
      label: `${label} shade`,
      layout: kit.pipelineLayout(frame, own),
      vertex: { module: shader, entryPoint: vertex, buffers: [...buffers] },
      ...(fragment && { fragment: { module: shader, entryPoint: fragment, targets: [] } }),
      primitive: { topology: options.topology ?? "triangle-list", cullMode: options.cull ?? "none", unclippedDepth: false },
      depthStencil: {
        format: depthFormat,
        depthWriteEnabled: true,
        depthCompare: "less",
        depthBias: 1,
        depthBiasSlopeScale: 1.5
      }
    })
  }

  return { kit, frame, maps, none, nothing: kit.group("none", none, []), scene, shade }
}
export type Base = ReturnType<typeof base>
