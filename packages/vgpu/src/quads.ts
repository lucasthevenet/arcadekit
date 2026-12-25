import * as V from "vgpu"
import type { Asset } from "arcadekit/assets"
import type { Renderer } from "arcadekit/browser"
import type { Instance, Node } from "./nodes.js"
import type { Holder, Store } from "./resources.js"
import shader from "./shader.js"

type Image = Asset.Texture | null
type Shape = Exclude<Node, { _tag: "Effect" | "Draw" | "Frame" }>
interface Sheet {
  readonly held: Holder
  readonly texture: V.Texture
  draw?: V.Draw
  used: boolean
}

// One row per quad. Attribute order matches vs_main in quads.wgsl.
const floats = 16
const stride = floats * Float32Array.BYTES_PER_ELEMENT
const layout: GPUVertexBufferLayout = {
  arrayStride: stride, stepMode: "instance",
  attributes: [0, 1, 2, 3].map(shaderLocation => ({ shaderLocation, offset: shaderLocation * 16, format: "float32x4" }))
}

function upload(gpu: V.Gpu, image: Image, colorSpace: PredefinedColorSpace) {
  const size = [image?.width ?? 1, image?.height ?? 1] as const
  const texture = V.texture(gpu, {
    kind: "2d", size, format: "rgba8unorm", usage: ["copy_dst", "texture_binding", "render_attachment"]
  })
  try {
    const target = { texture: texture.gpu }
    if (image) {
      // Asset.texture is structurally typed so the headless core has no DOM dependency.
      gpu.gpu.queue.copyExternalImageToTexture({ source: image as ImageBitmap }, { ...target, colorSpace }, size)
    } else {
      gpu.gpu.queue.writeTexture(target, new Uint8Array([255, 255, 255, 255]), {}, size)
    }
    return texture
  } catch (cause) {
    texture.destroy()
    throw cause
  }
}

/**
 * One growing instance buffer for the entire mount. Adjacent rows with the same image share a draw. The textures are in
 * the store, so panels that draw one image upload it once.
 */
export function quads(
  gpu: V.Gpu, resources: Store, filter: "nearest" | "linear", colorSpace: PredefinedColorSpace
) {
  const sheets = new Map<Image, Sheet>()
  const row: Instance = { x: 0, y: 0, width: 1, height: 1, tint: 0xffffff, alpha: 1, rotation: 0 }
  let data = new Float32Array(0)
  let buffer: V.Buffer | undefined
  let viewport: Renderer.Size
  let image: Image = null
  let count = 0
  let first = 0

  function begin(size: Renderer.Size, batches: readonly Renderer.Batch<Node>[]) {
    let required = 0
    for (const batch of batches) for (const node of batch.nodes) {
      if (node._tag === "Effect" || node._tag === "Draw" || node._tag === "Frame") continue
      required += node._tag === "Batch" ? node.count : 1
    }
    const max = Math.floor(gpu.device.limits.maxBufferSize / stride)
    if (required > max) throw new RangeError("Quad batch exceeds WebGPU buffer limit")
    if (required * floats > data.length) {
      const capacity = Math.min(max, Math.max(required, 64, 2 * data.length / floats))
      data = new Float32Array(capacity * floats)
      for (const sheet of sheets.values()) {
        sheet.draw?.dispose()
        delete sheet.draw
      }
      buffer?.destroy()
      buffer = gpu.device.createBuffer({ size: data.byteLength, usage: ["copy_dst", "vertex"] })
    }
    viewport = size
    first = count = 0
    for (const sheet of sheets.values()) sheet.used = false
  }

  function write(x: number, y: number, width: number, height: number, color: number, alpha = 1,
    rotation = 0, circle = false, frame?: readonly [number, number, number, number]) {
    const i = count++ * floats
    data[i] = x
    data[i + 1] = y
    data[i + 2] = width
    data[i + 3] = height
    data[i + 4] = frame ? frame[0] / image!.width : 0
    data[i + 5] = frame ? frame[1] / image!.height : 0
    data[i + 6] = frame ? frame[2] / image!.width : 1
    data[i + 7] = frame ? frame[3] / image!.height : 1
    data[i + 8] = ((color >>> 16) & 255) / 255
    data[i + 9] = ((color >>> 8) & 255) / 255
    data[i + 10] = (color & 255) / 255
    data[i + 11] = alpha
    data[i + 12] = Math.cos(rotation)
    data[i + 13] = Math.sin(rotation)
    data[i + 14] = Number(circle)
  }

  function flush(pass: V.FramePass) {
    if (count === first) return
    let sheet = sheets.get(image)
    if (!sheet) {
      const held = resources.holder()
      const source = image
      const texture = held.take(source, {
        make: () => upload(gpu, source, colorSpace),
        release: texture => texture.destroy()
      })
      sheet = { held, texture, used: false }
      sheets.set(image, sheet)
    }
    if (!sheet.draw) {
      sheet.draw = V.draw(gpu, {
        shader, vertices: 6, blend: "alpha",
        geometry: { vertexBuffers: [buffer!.gpu], vertexBufferLayouts: [layout] },
        set: { image: sheet.texture, filtering: V.sampler(gpu, { minFilter: filter, magFilter: filter }) }
      })
    }
    if (!sheet.used) sheet.draw.set({ viewport })
    sheet.used = true
    pass.draw(sheet.draw, { firstInstance: first, instances: count - first })
    first = count
  }

  function push(pass: V.FramePass, node: Shape) {
    if (node._tag === "Batch" && !node.count) return
    const next = "image" in node ? node.image : null
    if (image !== next) flush(pass)
    image = next
    switch (node._tag) {
      case "Rect": {
        const { x, y, width, height, fill, alpha, rotation } = node.props
        write(x, y, width, height, fill, alpha, rotation)
        break
      }
      case "Circle": {
        const { x, y, radius: r, fill, alpha } = node.props
        write(x - r, y - r, 2 * r, 2 * r, fill, alpha, 0, true)
        break
      }
      case "Sprite": {
        const { x, y, width, height, frame, tint = 0xffffff, alpha, rotation } = node.props
        write(x, y, width ?? frame?.[2] ?? node.image.width, height ?? frame?.[3] ?? node.image.height,
          tint, alpha, rotation, false, frame)
        break
      }
      case "Batch":
        for (let i = 0; i < node.count; i++) {
          row.x = row.y = row.rotation = 0
          row.width = image?.width ?? 1
          row.height = image?.height ?? 1
          row.tint = 0xffffff
          row.alpha = 1
          node.write(row, i)
          write(row.x, row.y, row.width, row.height, row.tint, row.alpha, row.rotation)
        }
    }
  }

  function release(key: Image, sheet: Sheet) {
    sheets.delete(key)
    sheet.draw?.dispose()
    sheet.held.drop()
  }
  return {
    begin, push, flush,
    end() {
      if (count) buffer!.write(data.subarray(0, count * floats))
      for (const [key, sheet] of sheets) if (!sheet.used) release(key, sheet)
      image = null
    },
    destroy() {
      for (const [key, sheet] of sheets) release(key, sheet)
      buffer?.destroy()
    }
  }
}
