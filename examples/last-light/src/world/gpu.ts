/** What a binding holds. Every group in this renderer is a list of these, in binding order. */
export type Slot =
  | "uniform"
  | "read"
  | "write"
  | "texture"
  | "array"
  | "depth"
  | "depth-array"
  | "sampler"
  | "comparison"
  | "unfiltered"
  | { readonly storage: GPUTextureFormat }

const both = 1 | 2 // GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT
const computing = 4
/** Who reads a group: the stages that draw, those that compute, or all of them. */
const stages = { false: both, true: computing, too: both | computing } as const

function entry(slot: Slot, binding: number, visibility: number): GPUBindGroupLayoutEntry {
  if (typeof slot === "object") return { binding, visibility: computing, storageTexture: { format: slot.storage } }
  switch (slot) {
    case "uniform":
      return { binding, visibility, buffer: { type: "uniform" } }
    case "read":
      return { binding, visibility, buffer: { type: "read-only-storage" } }
    case "write":
      return { binding, visibility: computing, buffer: { type: "storage" } }
    case "texture":
      return { binding, visibility, texture: {} }
    case "array":
      return { binding, visibility, texture: { viewDimension: "2d-array" } }
    case "unfiltered":
      return { binding, visibility, texture: { sampleType: "unfilterable-float" } }
    case "depth":
      return { binding, visibility, texture: { sampleType: "depth" } }
    case "depth-array":
      return { binding, visibility, texture: { sampleType: "depth", viewDimension: "2d-array" } }
    case "sampler":
      return { binding, visibility, sampler: {} }
    case "comparison":
      return { binding, visibility, sampler: { type: "comparison" } }
    default:
      return slot satisfies never
  }
}

export type Resource = GPUBuffer | GPUTexture | GPUTextureView | GPUSampler

/** Numbers and colours for the head of a shader, by their names in it. */
export const constants = (values: Readonly<Record<string, number | readonly number[]>>) =>
  Object.entries(values)
    .map(([name, n]) => `const ${name} = ${typeof n === "number" ? `f32(${n})` : `vec${n.length}f(${n.join(", ")})`};\n`)
    .join("")

/** The few WebGPU calls every part of the picture repeats. All it makes dies with the device. */
export function toolkit(device: GPUDevice) {
  const { queue } = device

  function buffer(label: string, usage: number, data: ArrayBufferView | number): GPUBuffer {
    const bytes = typeof data === "number" ? data : data.byteLength
    const made = device.createBuffer({ label, size: Math.max(16, Math.ceil(bytes / 4) * 4), usage: usage | 8 })
    if (typeof data !== "number" && bytes > 0) {
      queue.writeBuffer(made, 0, data.buffer as ArrayBuffer, data.byteOffset, Math.ceil(bytes / 4) * 4)
    }
    return made
  }

  function layout(label: string, slots: readonly Slot[], compute: boolean | "too" = false): GPUBindGroupLayout {
    return device.createBindGroupLayout({
      label,
      entries: slots.map((slot, i) => entry(slot, i, stages[`${compute}`]))
    })
  }

  function group(label: string, of: GPUBindGroupLayout, resources: readonly Resource[]): GPUBindGroup {
    return device.createBindGroup({
      label,
      layout: of,
      entries: resources.map((resource, binding) => ({
        binding,
        resource:
          resource instanceof GPUBuffer
            ? { buffer: resource }
            : resource instanceof GPUTexture
              ? resource.createView()
              : resource
      }))
    })
  }

  return {
    device,
    queue,
    buffer,
    layout,
    group,
    /** GPUBufferUsage bits, named for what this renderer does with them. */
    uniform: (label: string, data: ArrayBufferView | number) => buffer(label, 64, data),
    storage: (label: string, data: ArrayBufferView | number) => buffer(label, 128, data),
    vertices: (label: string, data: ArrayBufferView | number) => buffer(label, 32, data),
    indices: (label: string, data: Uint32Array) => buffer(label, 16, data),
    shader: (label: string, ...code: readonly string[]) =>
      device.createShaderModule({ label, code: code.join("\n") }),
    write: (target: GPUBuffer, data: ArrayBufferView, at = 0) =>
      queue.writeBuffer(target, at, data.buffer as ArrayBuffer, data.byteOffset, data.byteLength),
    pipelineLayout: (...groups: readonly GPUBindGroupLayout[]) =>
      device.createPipelineLayout({ bindGroupLayouts: [...groups] })
  }
}
export type Toolkit = ReturnType<typeof toolkit>

/** Ask the browser for a device of our own. Everything made with it dies when it is destroyed. */
export async function connect(): Promise<Toolkit> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })
  if (!adapter) throw new Error("This browser offers no WebGPU adapter")
  const { maxStorageBuffersPerShaderStage } = adapter.limits
  const device = await adapter.requestDevice({
    label: "Last Light",
    requiredFeatures: adapter.features.has("rg11b10ufloat-renderable") ? ["rg11b10ufloat-renderable"] : [],
    requiredLimits: { maxStorageBuffersPerShaderStage: Math.min(10, maxStorageBuffersPerShaderStage) }
  })
  device.addEventListener("uncapturederror", event => console.error((event as GPUUncapturedErrorEvent).error.message))
  return toolkit(device)
}
