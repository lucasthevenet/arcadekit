import { init } from "vgpu/mock"

/** The numbers that a browser with WebGPU has. Node has none. */
Object.assign(globalThis, {
  GPUBufferUsage: {
    MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128,
    INDIRECT: 256, QUERY_RESOLVE: 512
  },
  GPUTextureUsage: { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 },
  GPUShaderStage: { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 },
  GPUMapMode: { READ: 1, WRITE: 2 },
  GPUColorWrite: { ALL: 15 }
})

/** A device that draws nothing and writes down what it was asked to do. */
export async function darkroom() {
  const gpu = await init()
  const device = gpu.gpu
  const newest = new Map<string, readonly [number, number]>()
  const writes: number[][] = []
  /** Textures and buffers that take memory now, by name. */
  const held = new Map<GPUTexture | GPUBuffer, string>()
  let passes = 0

  function hold(thing: GPUTexture | GPUBuffer, name: string) {
    held.set(thing, name)
    // vgpu does not destroy what it knows as its own mock.
    Reflect.deleteProperty(thing, "__vgpuMockBytes")
    thing.destroy = () => {
      held.delete(thing)
      return undefined
    }
  }
  const createTexture = device.createTexture.bind(device)
  device.createTexture = described => {
    const texture = createTexture(described)
    newest.set(described.label ?? "", [texture.width, texture.height])
    hold(texture, described.label ?? "a texture")
    return texture
  }
  const createBuffer = device.createBuffer.bind(device)
  device.createBuffer = described => {
    const buffer = createBuffer(described)
    // The garbage collector takes the numbers of a program, which vgpu names `program.binding`.
    if (!described.label?.includes(".")) hold(buffer, described.label ?? "a buffer")
    return buffer
  }
  const createCommandEncoder = device.createCommandEncoder.bind(device)
  device.createCommandEncoder = described => {
    const encoder = createCommandEncoder(described)
    const beginRenderPass = encoder.beginRenderPass.bind(encoder)
    encoder.beginRenderPass = pass => {
      passes++
      return beginRenderPass(pass)
    }
    return encoder
  }
  const { queue } = device
  const writeBuffer = queue.writeBuffer.bind(queue)
  Object.assign(queue, {
    writeBuffer(buffer: GPUBuffer, offset: number, data: ArrayBuffer | ArrayBufferView<ArrayBuffer>, from?: number, size?: number) {
      const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)
      if (bytes.byteLength % 4 === 0) writes.push([...new Float32Array(bytes.slice().buffer)])
      writeBuffer(buffer, offset, data, from, size)
    }
  })
  return {
    gpu,
    /** Width and height of the newest texture whose name begins like this. A target that is resized makes a new one. */
    size: (name: string) => [...newest].find(([label]) => label.startsWith(name))?.[1],
    /** The names of everything that takes memory now. */
    held: () => [...held.values()].sort(),
    /** What was sent to the device and how many pictures were drawn since the last call. */
    take() {
      const taken = { passes, writes: [...writes] }
      passes = 0
      writes.length = 0
      return taken
    }
  }
}

/** Did the picture begin without the ones before it? `resolve.wgsl` reads that behind the sizes and the jitter. */
export function cuts({ writes }: { readonly writes: readonly number[][] }, [width, height]: readonly [number, number]) {
  const how = writes.flatMap(sent => sent.flatMap((_, i) =>
    sent[i + 2] === width && sent[i + 3] === height && Math.abs(sent[i + 4]!) <= 0.5 ? [sent[i + 6]!] : []))
  if (how.length === 0) throw new Error("No picture was drawn")
  return how.includes(1)
}
