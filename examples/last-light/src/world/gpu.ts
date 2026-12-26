/** The few WebGPU calls that painting at load repeats. All it makes dies with the device. */
export function toolkit(device: GPUDevice) {
  const { queue } = device
  return {
    device,
    uniform(label: string, data: Float32Array<ArrayBuffer>) {
      const made = device.createBuffer({ label, size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      queue.writeBuffer(made, 0, data)
      return made
    },
    /** Of a group that holds so many textures. */
    layout: (label: string, textures: number) =>
      device.createBindGroupLayout({
        label,
        entries: Array.from({ length: textures }, (_, binding) => ({ binding, visibility: GPUShaderStage.FRAGMENT, texture: {} }))
      }),
    group: (label: string, layout: GPUBindGroupLayout, resources: readonly GPUBindingResource[]) =>
      device.createBindGroup({ label, layout, entries: resources.map((resource, binding) => ({ binding, resource })) }),
    shader: (label: string, ...code: readonly string[]) => device.createShaderModule({ label, code: code.join("\n") }),
    pipelineLayout: (...groups: readonly GPUBindGroupLayout[]) => device.createPipelineLayout({ bindGroupLayouts: [...groups] })
  }
}
export type Toolkit = ReturnType<typeof toolkit>

/** Fetch from the graphics card what `copy` puts into a buffer of so many bytes. */
async function fetched({ device }: Toolkit, size: number, copy: (encoder: GPUCommandEncoder, to: GPUBuffer) => void) {
  const to = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  const encoder = device.createCommandEncoder()
  copy(encoder, to)
  device.queue.submit([encoder.finish()])
  await to.mapAsync(GPUMapMode.READ)
  const bytes = to.getMappedRange().slice(0)
  to.destroy()
  return bytes
}
export const numbersOf = (kit: Toolkit, from: GPUBuffer) =>
  fetched(kit, from.size, (encoder, to) => encoder.copyBufferToBuffer(from, 0, to, 0, from.size))

/** The pixels of one layer or one copy of a texture, without the gaps that WebGPU leaves between short rows. */
export async function pixelsOf(kit: Toolkit, texture: GPUTexture, layer = 0, mipLevel = 0) {
  const [width, height] = [texture.width >> mipLevel, texture.height >> mipLevel]
  const row = width * (texture.format === "rgba16float" ? 8 : 4)
  const bytesPerRow = Math.ceil(row / 256) * 256
  const bytes = await fetched(kit, bytesPerRow * height, (encoder, buffer) =>
    encoder.copyTextureToBuffer({ texture, mipLevel, origin: [0, 0, layer] }, { buffer, bytesPerRow }, [width, height])
  )
  if (row === bytesPerRow) return bytes
  const close = new Uint8Array(row * height)
  for (let y = 0; y < height; y++) close.set(new Uint8Array(bytes, y * bytesPerRow, row), y * row)
  return close.buffer
}

/** Ask the browser for a device that only paints at load. */
export async function connect(): Promise<Toolkit> {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" })
  if (!adapter) throw new Error("This browser offers no WebGPU adapter")
  const device = await adapter.requestDevice({ label: "Last Light, surfaces and sky" })
  device.addEventListener("uncapturederror", event => console.error((event as GPUUncapturedErrorEvent).error.message))
  return toolkit(device)
}
