import { DataTexture, LinearFilter, RepeatWrapping } from "three"
import code from "./clouds.wgsl?raw"

// Dimensions must be whole workgroups. Trace once at load time, then sample
// a single cylindrical panorama in WebGL without copying pixels per frame.
const width = 1536
const height = 256
const size = width * height * 4

async function trace(device: GPUDevice, sunAngle: number) {
  const pipeline = await device.createComputePipelineAsync({
    layout: "auto",
    compute: {
      module: device.createShaderModule({ code }),
      entryPoint: "main",
      constants: { width, height, sunAngle }
    }
  })
  // Hardware trilinear interpolation turns a repeatable lattice into 3D noise.
  let seed = 124
  const field = device.createTexture({
    size: [64, 64, 64],
    dimension: "3d",
    format: "r8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST
  })
  device.queue.writeTexture(
    { texture: field },
    Uint8Array.from({ length: 64 ** 3 }, () => (seed = (seed * 16807) % 2147483647) >>> 23),
    { bytesPerRow: 64, rowsPerImage: 64 },
    [64, 64, 64]
  )
  const sampler = device.createSampler({
    addressModeU: "repeat",
    addressModeV: "repeat",
    addressModeW: "repeat",
    minFilter: "linear",
    magFilter: "linear"
  })
  const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
  const staging = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ })
  const encoder = device.createCommandEncoder()
  const pass = encoder.beginComputePass()
  pass.setPipeline(pipeline)
  pass.setBindGroup(
    0,
    device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: field.createView() },
        { binding: 1, resource: sampler },
        { binding: 2, resource: { buffer: output } }
      ]
    })
  )
  pass.dispatchWorkgroups(width / 8, height / 8)
  pass.end()
  encoder.copyBufferToBuffer(output, 0, staging, 0, size)
  device.queue.submit([encoder.finish()])
  await staging.mapAsync(GPUMapMode.READ)
  return new Uint8Array(staging.getMappedRange()).slice()
}

// The menu and race remain available while the optional device is busy.
// Release the device after the one readback, including on failure or unmount.
export function cloudLayer(enabled: boolean, sunAngle: number) {
  const map = new DataTexture(new Uint8Array(4), 1, 1)
  map.wrapS = RepeatWrapping
  map.minFilter = map.magFilter = LinearFilter
  map.needsUpdate = true
  let active = true
  let device: GPUDevice | undefined
  async function bake() {
    const adapter = await navigator.gpu.requestAdapter()
    if (!active || !adapter) return
    device = await adapter.requestDevice()
    try {
      if (!active) return
      const data = await trace(device, sunAngle)
      if (!active) return
      map.dispose()
      map.image = { data, width, height }
      map.needsUpdate = true
    } finally {
      device.destroy()
      device = undefined
    }
  }
  if (enabled)
    void bake().catch(error => {
      if (active) console.warn("Using the painted sky without volumetric clouds", error)
    })
  function dispose() {
    active = false
    device?.destroy()
    map.dispose()
  }
  return { map, dispose }
}
