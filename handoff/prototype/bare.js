// What the renderer needs from WebGPU, written on WebGPU itself: the same eight calls that the prototype makes to vgpu.
// Bindings are laid out from the text of the shader, so nothing is found out at run time and nothing depends on what a shader uses.
const U = GPUBufferUsage, usages = { vertex: U.VERTEX, index: U.INDEX, uniform: U.UNIFORM, copy_dst: U.COPY_DST }, stores = new WeakMap()
const storeOf = device => { if (!stores.has(device)) stores.set(device, { modules: new Map(), pipelines: new Map(), layouts: new Map(), views: new WeakMap() }); return stores.get(device) }
class Buffer {
  constructor(device, size, usage) { this.queue = device.queue; this.gpu = device.createBuffer({ size, usage }) }
  write(data, at = 0) { this.queue.writeBuffer(this.gpu, at, data) }
  destroy() { this.gpu.destroy() }
}
class Image {
  constructor(device, size, format, sampleCount, usage) { Object.assign(this, { device, size, gpu: device.createTexture({ size, format, sampleCount, usage }) }); this.view = this.gpu.createView() }
  async read() {
    const [w, h] = this.size, row = Math.ceil(w * 4 / 256) * 256, to = this.device.createBuffer({ size: row * h, usage: U.COPY_DST | U.MAP_READ }), e = this.device.createCommandEncoder()
    e.copyTextureToBuffer({ texture: this.gpu }, { buffer: to, bytesPerRow: row }, [w, h]); this.device.queue.submit([e.finish()]); await to.mapAsync(GPUMapMode.READ)
    const from = new Uint8Array(to.getMappedRange()), out = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) out.set(from.subarray(y * row, y * row + w * 4), y * w * 4); to.destroy(); return out
  }
}
export const wrap = gpu => ({ gpu: gpu.gpu, device: { createBuffer: ({ size, usage }) => new Buffer(gpu.gpu, size, usage.reduce((a, u) => a | usages[u], 0)) } })
export const storage = (gpu, size, { indirect } = {}) => new Buffer(gpu.gpu, size, U.STORAGE | U.COPY_DST | U.COPY_SRC | (indirect ? U.INDIRECT : 0))
export const sampler = (gpu, options) => ({ view: gpu.gpu.createSampler(options) })
export function target(gpu, { size, format, depth, msaa, clearColor = [0, 0, 0, 1] }) {
  const T = GPUTextureUsage, d = gpu.gpu, count = msaa ? 4 : 1, color = new Image(d, size, format, 1, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING | T.COPY_SRC), many = msaa && new Image(d, size, format, 4, T.RENDER_ATTACHMENT), deep = depth && new Image(d, size, depth, count, T.RENDER_ATTACHMENT | T.TEXTURE_BINDING)
  return { size, color, depth: deep, sign: { colorFormats: [format], depthStencilFormat: depth, sampleCount: count }, key: `${format} ${depth} ${count}`, pass: {
    colorAttachments: [{ view: (many || color).view, resolveTarget: many ? color.view : undefined, clearValue: clearColor, loadOp: "clear", storeOp: many ? "discard" : "store" }],
    depthStencilAttachment: deep ? { view: deep.view, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: many ? "discard" : "store" } : undefined } }
}
export const prepareShader = text => text
/** The names in a shader, with their places and what may stand there. */
function read(device, text, visibility) {
  const s = storeOf(device), key = `${visibility}${text}`; let m = s.modules.get(key); if (m) return m
  const names = [], entries = [...text.matchAll(/@group\(0\) @binding\((\d+)\) var(<[^>]*>)?\s*(\w+)\s*:\s*(\w+)/g)].map(([, at, space, name, type]) => { names.push(name); return { binding: +at, visibility,
    ...(space?.includes("uniform") ? { buffer: { type: "uniform" } } : space ? { buffer: { type: space.includes("read_write") ? "storage" : "read-only-storage" } } : type === "sampler" ? { sampler: {} } : type === "sampler_comparison" ? { sampler: { type: "comparison" } } : { texture: { sampleType: type.includes("depth") ? "depth" : "float" } }) } })
  const group = device.createBindGroupLayout({ entries }); m = { id: s.modules.size, names, entries, group, layout: device.createPipelineLayout({ bindGroupLayouts: [group] }), module: device.createShaderModule({ code: text }) }; s.modules.set(key, m); return m
}
const bind = (device, m, set) => device.createBindGroup({ layout: m.group, entries: m.entries.map(({ binding }, i) => { const v = set[m.names[i]]; return { binding, resource: v.view ?? { buffer: v.gpu } } }) })
const over = { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" }
class Draw {
  constructor(device, o) { Object.assign(this, { device, o, m: read(device, o.shader, GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT) }); this.group = bind(device, this.m, o.set); this.key = JSON.stringify([this.m.id, o.cull, o.blend, o.depth, o.geometry?.vertexBufferLayouts]) }
  about(t) { const { o, m } = this; return { layout: m.layout, vertex: { module: m.module, buffers: o.geometry?.vertexBufferLayouts ?? [] }, fragment: { module: m.module, targets: [{ format: t.sign.colorFormats[0], blend: o.blend ? { color: over, alpha: over } : undefined }] }, primitive: { cullMode: o.cull ?? "none" },
    depthStencil: t.depth && o.depth !== false ? { format: t.sign.depthStencilFormat, depthWriteEnabled: o.depth?.write ?? true, depthCompare: o.depth?.compare ?? "less-equal" } : undefined, multisample: { count: t.sign.sampleCount } } }
  async compile(t) { const { pipelines } = storeOf(this.device), k = this.key + t.key; if (!pipelines.has(k)) pipelines.set(k, await this.device.createRenderPipelineAsync(this.about(t))) }
  pipeline(t) { const { pipelines } = storeOf(this.device), k = this.key + t.key; if (!pipelines.has(k)) pipelines.set(k, this.device.createRenderPipeline(this.about(t))); return pipelines.get(k) }
  into(p, t, last, how) {
    const { o } = this, g = o.geometry; if (last !== this) { p.setPipeline(this.pipeline(t)); p.setBindGroup(0, this.group); if (g) { g.vertexBuffers.forEach((b, i) => p.setVertexBuffer(i, b)); p.setIndexBuffer(g.indexBuffer, g.indexFormat) } }
    if (how?.indirect) p.drawIndexedIndirect(how.indirect.buffer.gpu, how.indirect.offset); else p.draw(o.vertices)
  }
}
export const draw = (gpu, o) => new Draw(gpu.gpu, o)
class Compute {
  constructor(device, text) { this.device = device; this.m = read(device, text, GPUShaderStage.COMPUTE) }
  get about() { return { layout: this.m.layout, compute: { module: this.m.module } } }
  async compile() { this.m.pipeline ??= await this.device.createComputePipelineAsync(this.about) }
  set(set) { this.group = bind(this.device, this.m, set) }
}
export const compute = (gpu, text) => new Compute(gpu.gpu, text)
export function bundle(gpu, { target }, record) {
  const p = gpu.gpu.createRenderBundleEncoder(target.sign); let last; record({ draw(d, how) { d.into(p, target, last, how); last = d } }); return { gpu: p.finish(), dispose() {} }
}
export function frame(gpu, paint) {
  const device = gpu.gpu, e = device.createCommandEncoder()
  paint({
    computePass(go) { const p = e.beginComputePass(); let last; go({ dispatch(c, x) { if (!last) p.setPipeline(c.m.pipeline ??= device.createComputePipeline(c.about)); last = c; p.setBindGroup(0, c.group); p.dispatchWorkgroups(x) } }); p.end() },
    pass(t, go) { const p = e.beginRenderPass(t.pass); if (go instanceof Draw) go.into(p, t); else go({ bundles: (...l) => p.executeBundles(l.map(b => b.gpu)) }); p.end() }
  })
  device.queue.submit([e.finish()]); return { done: device.queue.onSubmittedWorkDone() }
}
