import type { Size } from "./types.js"
import { flat, painted, premultiplied, type Store, type Target, target } from "./memory.js"
import { cover } from "./wgsl.js"

const code = `${cover}
@group(0) @binding(0) var image: texture_2d<f32>;
@group(0) @binding(1) var soft: sampler;
fn near(uv: vec2f, x: f32, y: f32) -> vec3f {
  return textureSampleLevel(image, soft, uv + vec2f(x, y) / vec2f(textureDimensions(image)), 0.).rgb;
}
fn four(uv: vec2f, far: f32) -> vec3f {
  return (near(uv, -far, -far) + near(uv, far, -far) + near(uv, -far, far) + near(uv, far, far)) * .25;
}
fn bright(light: vec3f) -> vec3f {
  let peak = max(light.r, max(light.g, light.b));
  return min(light, vec3f(64.)) * saturate(1. - 1. / max(peak, 1e-3));
}
@fragment fn first(v: Cover_) -> @location(0) vec4f {
  let above = bright(near(v.uv, -.5, -.5)) + bright(near(v.uv, .5, -.5));
  let below = bright(near(v.uv, -.5, .5)) + bright(near(v.uv, .5, .5));
  return vec4f((above + below) * .25, 1.);
}
@fragment fn down(v: Cover_) -> @location(0) vec4f { return vec4f(four(v.uv, 1.), 1.); }
@fragment fn up(v: Cover_) -> @location(0) vec4f { return vec4f(four(v.uv, .5) * .7, .7); }`

export interface Glow {
  readonly layout: GPUBindGroupLayout
  readonly first: GPURenderPipeline
  readonly down: GPURenderPipeline
  readonly up: GPURenderPipeline
}
export async function glowOn(device: GPUDevice): Promise<Glow> {
  const layout = device.createBindGroupLayout({
    label: "glow", entries: [{ binding: 0, visibility: 2, texture: {} }, { binding: 1, visibility: 2, sampler: {} }]
  })
  const module = device.createShaderModule({ label: "glow", code })
  const make = (entryPoint: string, blend?: GPUBlendState) => device.createRenderPipelineAsync({
    label: "glow", layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), vertex: { module, entryPoint: "main_" },
    fragment: { module, entryPoint, targets: [{ format: painted, ...blend && { blend } }] }
  })
  const [first, down, up] = await Promise.all([make("first"), make("down"), make("up", premultiplied)])
  return { layout, first, down, up }
}

/** An image half as large, another half of that, and so on, to be blurred on the way down and up again. */
export class Blur {
  private readonly images: readonly Target[]
  private readonly groups = new WeakMap<GPUTextureView, GPUBindGroup>()

  constructor(private readonly store: Store, private readonly glow: Glow, [width, height]: Size) {
    const images: Target[] = []
    for (let part = 2; images.length < 7 && (!images.length || Math.min(width, height) / part >= 4); part *= 2) {
      images.push(target(store, "glow", [Math.max(1, Math.round(width / part)), Math.max(1, Math.round(height / part))], flat))
    }
    this.images = images
  }
  get view() { return this.images[0]!.view }

  paint(from: GPUTextureView) {
    const { images, glow, store } = this
    const draw = (pipeline: GPURenderPipeline, from: GPUTextureView, to: Target, loadOp: GPULoadOp) => {
      let group = this.groups.get(from)
      if (!group) {
        const entries = [{ binding: 0, resource: from }, { binding: 1, resource: store.sampler("soft") }]
        this.groups.set(from, group = store.device.createBindGroup({ layout: glow.layout, entries }))
      }
      const pass = store.encoder.beginRenderPass({ label: "glow", colorAttachments: [{ view: to.view, loadOp, storeOp: "store" }] })
      pass.setPipeline(pipeline)
      pass.setBindGroup(0, group)
      pass.draw(3)
      pass.end()
    }
    images.forEach((image, i) => i ? draw(glow.down, images[i - 1]!.view, image, "clear") : draw(glow.first, from, image, "clear"))
    for (let i = images.length - 1; i > 0; i--) draw(glow.up, images[i]!.view, images[i - 1]!, "load")
  }
  destroy() { for (const image of this.images) image.destroy() }
}
