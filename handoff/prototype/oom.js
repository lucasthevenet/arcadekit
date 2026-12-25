// Ask for an image that no computer has room for, while a picture is up. Is it caught, and does the picture go on?
import * as V from "vgpu"
import * as Mini from "./mini.js"
import * as S from "./scenes.ts"
window.go = async () => {
  const out = {}, screen = [480, 270], loose = [], gpu = await V.init({ requiredFeatures: ["indirect-first-instance"] }), device = gpu.gpu
  device.addEventListener("uncapturederror", e => loose.push(e.error.constructor.name)); let lost = false; device.lost.then(() => { lost = true })
  const room = await Mini.open(gpu, { screen }), loaded = await room.load(S.cubePicture), read = () => loaded.out.color.read({ mipLevel: 0, region: "all" })
  await loaded.show(S.cubeData(1, 200, screen)); const before = await read()
  const { maxTextureDimension2D: wide, maxTextureArrayLayers: layers, maxBufferSize } = device.limits; out.limits = { wide, layers, maxBufferSize }
  for (const [name, make] of [["an image of all layers at full size", () => device.createTexture({ size: [wide, wide, layers], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })], ["a buffer over the limit", () => device.createBuffer({ size: maxBufferSize * 2, usage: GPUBufferUsage.STORAGE })]]) {
    device.pushErrorScope("out-of-memory"); device.pushErrorScope("validation"); let threw = null, made; try { made = make() } catch (e) { threw = e.constructor.name }
    const [validation, memory] = [await device.popErrorScope(), await device.popErrorScope()]; made?.destroy()
    out[name] = { threw, memory: memory && `${memory.constructor.name}: ${memory.message.slice(0, 90)}`, validation: validation && validation.message.slice(0, 90) }
  }
  await loaded.show(S.cubeData(2, 200, screen)); await loaded.show(S.cubeData(1, 200, screen)); const after = await read(); let n = 0; for (let i = 0; i < before.length; i++) if (before[i] !== after[i]) n++
  out["channels apart before and after"] = n; out["device lost"] = lost; out["errors that nobody caught"] = loose; return out
}
