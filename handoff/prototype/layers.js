import * as V from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import * as Mini from "./mini.js"
import * as S from "./scenes.ts"

const screen = [480, 270]
// ---- count what the browser is asked for, by whoever asks
const asked = { buffers: 0, textures: 0, binds: 0, pipelines: 0, blocking: 0, bundles: 0 }, live = { now: 0, most: 0 }
for (const [name, ...keys] of [["createTexture", "textures"], ["createBindGroup", "binds"], ["createRenderPipelineAsync", "pipelines"], ["createComputePipelineAsync", "pipelines"], ["createRenderPipeline", "pipelines", "blocking"], ["createComputePipeline", "pipelines", "blocking"], ["createRenderBundleEncoder", "bundles"]]) {
  const real = GPUDevice.prototype[name]; GPUDevice.prototype[name] = function (...a) { for (const k of keys) asked[k]++; return real.apply(this, a) }
}
let counting = true
{ const real = GPUDevice.prototype.createBuffer, end = GPUBuffer.prototype.destroy, sizes = new WeakMap()
  GPUDevice.prototype.createBuffer = function (d) { asked.buffers++; const b = real.call(this, d); if (counting) { sizes.set(b, d.size); live.now += d.size; live.most = Math.max(live.most, live.now) } return b }
  GPUBuffer.prototype.destroy = function () { live.now -= sizes.get(this) ?? 0; sizes.delete(this); return end.call(this) } }
let direct = 0; for (const n of ["draw", "drawIndexed", "drawIndirect", "drawIndexedIndirect"]) { const real = GPURenderPassEncoder.prototype[n]; GPURenderPassEncoder.prototype[n] = function (...a) { direct++; return real.apply(this, a) } }
const zero = () => { for (const k in asked) asked[k] = 0; direct = 0 }, now = () => ({ ...asked, direct }), any = o => Object.values(o).reduce((a, b) => a + b, 0)
const mid = l => +[...l].sort((a, b) => a - b)[l.length >> 1].toFixed(2), top = l => +Math.max(...l).toFixed(2), MB = b => +(b / 1048576).toFixed(2)
const read = t => t.color.read({ mipLevel: 0, region: "all" })
const apart = async (a, b) => { const x = await read(a), y = await read(b); let n = 0, most = 0; for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - y[i]); if (d) { n++; most = Math.max(most, d) } } return { channels: n, most, of: x.length } }
const png = async t => { const d = await read(t), c = document.createElement("canvas"); c.width = t.size[0]; c.height = t.size[1]; c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(d), ...t.size), 0, 0); return c.toDataURL() }
const hex = c => { const n = typeof c === "string" ? parseInt(c.slice(1), 16) : c; return [n >> 16, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }) }

// ---- the references, in plain vgpu with hand-written WGSL, and no culling
const common = `struct Eye { clip: mat4x4f, at: vec4f }
  fn shade(map: texture_depth_2d, c: sampler_comparison, sun: mat4x4f, reach: f32, p: vec3f, n: vec3f) -> f32 { let texel = 2. * reach / 1024.; let q = sun * vec4f(p + n * texel * 1.5, 1.); let uv = q.xy * vec2f(.5, -.5) + .5; let l = textureSampleCompareLevel(map, c, uv, q.z - .0005); return select(l, 1., any(uv != saturate(uv))); }`
const cubeText = `${common} struct Row { at: vec3f, turn: f32, color: vec3f, heat: f32 }
  @group(0) @binding(0) var<uniform> eye: Eye; @group(0) @binding(1) var<storage, read> rows: array<Row>; @group(0) @binding(2) var map: texture_depth_2d; @group(0) @binding(3) var c: sampler_comparison; @group(0) @binding(4) var<uniform> sun: Eye;
  struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) i: u32 }
  fn t(a: f32, p: vec3f) -> vec3f { let c = cos(a); let s = sin(a); return vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s); }
  @vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) i: u32) -> Out { let r = rows[i]; let w = t(r.turn, p) + r.at; return Out(eye.clip * vec4f(w, 1), w, t(r.turn, n), i); }
  @fragment fn fs_main(v: Out) -> @location(0) vec4f { let r = rows[v.i]; let n = normalize(v.n); let f = max(dot(n, normalize(vec3f(.5, 1, .3))), 0.); return vec4f(r.color * (.15 + f * shade(map, c, sun.clip, 17., v.p, n) + 6. * r.heat), 1); }`
const landText = body => `${common} struct Row { at: vec3f, size: f32, tint: vec3f }
  @group(0) @binding(0) var<uniform> eye: Eye; @group(0) @binding(1) var<storage, read> rows: array<Row>; @group(0) @binding(2) var map: texture_depth_2d; @group(0) @binding(3) var c: sampler_comparison; @group(0) @binding(4) var<uniform> sun: Eye; @group(0) @binding(5) var<storage, read> glow: array<f32>;
  struct Out { @builtin(position) clip: vec4f, @location(0) p: vec3f, @location(1) n: vec3f, @location(2) @interpolate(flat) i: u32, @location(3) shade: f32 }
  fn lit(a: vec3f, p: vec3f, n: vec3f) -> vec3f { return a * vec3f(${hex("#fff4e0").join(", ")}) * (.3 + max(dot(n, normalize(vec3f(.5, 1, .3))), 0.) * shade(map, c, sun.clip, 90., p, n)); }
  ${body}`
const chunkText = landText(`@vertex fn vs_main(@location(0) p: vec3f, @location(1) shade: f32, @builtin(instance_index) i: u32) -> Out { let w = p + rows[i].at; return Out(eye.clip * vec4f(w, 1), w, vec3f(0.), i, shade); }
  @fragment fn fs_main(v: Out) -> @location(0) vec4f { let way = v.p - eye.at.xyz; let f = normalize(cross(dpdx(v.p), dpdy(v.p))); let n = select(f, -f, dot(f, way) > 0.); return vec4f(lit(vec3f(.3, .6, .2) * v.shade, v.p, n) + 0. * glow[0], 1); }`)
const critterText = landText(`@vertex fn vs_main(@location(0) p: vec3f, @location(1) n: vec3f, @builtin(instance_index) i: u32) -> Out { let r = rows[i]; let w = p * r.size + r.at; return Out(eye.clip * vec4f(w, 1), w, n, i, 0.); }
  @fragment fn fs_main(v: Out) -> @location(0) vec4f { return vec4f(lit(rows[v.i].tint * (1. + glow[0]), v.p, normalize(v.n)), 1); }`)
const dark = t => t.replace(/@fragment[\s\S]*$/, "@fragment fn fs_main() -> @location(0) vec4f { return vec4f(0.); }")
function reference(gpu) {
  const map = V.target(gpu, { size: [1024, 1024], format: "r8unorm", depth: "depth32float" }), world = V.target(gpu, { size: screen, format: "rgba16float", depth: "depth32float", msaa: true, clearColor: [0, 0, 0, 0] }), out = V.target(gpu, { size: screen, format: "rgba8unorm" })
  const soft = V.sampler(gpu, { magFilter: "linear", minFilter: "linear" }), c = V.sampler(gpu, { compare: "less-equal", magFilter: "linear", minFilter: "linear" })
  const last = V.draw(gpu, { depth: false, vertices: 3, set: { t: world.color, s: soft }, shader: prepareShader(`@group(0) @binding(0) var t: texture_2d<f32>; @group(0) @binding(1) var s: sampler; @vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0., 1.); } @fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f { return vec4f(sqrt(textureSampleLevel(t, s, at.xy / vec2f(480., 270.), 0.).rgb), 1); }`) })
  return { map, world, out, c, play: (dark, seen) => V.frame(gpu, f => { f.pass(map, p => { for (const [d, o] of dark) p.draw(d, o) }); f.pass(world, p => { for (const [d, o] of seen) p.draw(d, o) }); f.pass(out, last) }).done }
}
const eyeOf = camera => { const m = camera.inverse; return { clip: Array.from(camera.matrix), at: [m[8] / m[11], m[9] / m[11], m[10] / m[11], 1] } }

function boxOf(gpu) { const m = Mini.box().data, n = m.position.length / 3, v = new Float32Array(n * 6), k = Uint32Array.from(m.indices); for (let i = 0; i < n; i++) { v.set(m.position.subarray(i * 3, i * 3 + 3), i * 6); v.set(m.normal.subarray(i * 3, i * 3 + 3), i * 6 + 3) }
  const vertex = gpu.device.createBuffer({ size: v.byteLength, usage: ["vertex", "copy_dst"] }), index = gpu.device.createBuffer({ size: k.byteLength, usage: ["index", "copy_dst"] }); vertex.write(v); index.write(k)
  return { vertexBuffers: [vertex.gpu], vertexBufferLayouts: [{ arrayStride: 24, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32x3" }] }], indexBuffer: index.gpu, indexFormat: "uint32", indexCount: k.length } }
// ---- chunks, meshed on the CPU
const side = 16, wide = 32, dug = new Set(), high = (x, z) => dug.has(`${x},${z}`) ? 0 : Math.round(3 + 3 * Math.sin(x * .13) * Math.cos(z * .11) + 2 * Math.sin(x * .31 + z * .17))
function chunk(cx, cz) {
  const position = [], shade = [], indices = [], u = wide / side
  const quad = (a, b, c, d, s) => { const at = shade.length; for (const p of [a, b, c, d]) { position.push(...p); shade.push(s) } indices.push(at, at + 1, at + 2, at, at + 2, at + 3) }
  for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) { const x = i * u, z = j * u, gx = cx * side + i, gz = cz * side + j, y = high(gx, gz); quad([x, y, z], [x, y, z + u], [x + u, y, z + u], [x + u, y, z], 1)
    for (const [dx, dz, a, b, s] of [[1, 0, [u, u], [u, 0], .7], [-1, 0, [0, 0], [0, u], .6], [0, 1, [0, u], [u, u], .8], [0, -1, [u, 0], [0, 0], .5]]) { const low = high(gx + dx, gz + dz); if (low < y) quad([x + a[0], low, z + a[1]], [x + b[0], low, z + b[1]], [x + b[0], y, z + b[1]], [x + a[0], y, z + a[1]], s) } }
  return Object.freeze({ id: `${cx},${cz}`, corner: [cx * wide, 0, cz * wide], ground: { position: new Float32Array(position), shade: new Float32Array(shade), indices: new Uint32Array(indices) } })
}

const print = async t => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", await read(t))).subarray(0, 6), b => b.toString(16).padStart(2, "0")).join("")
window.go = async () => {
  const out = {}, errors = [], gpu = await V.init({ requiredFeatures: ["indirect-first-instance"] }); gpu.gpu.addEventListener("uncapturederror", e => errors.push(e.error.message.slice(0, 300)))
  // ======== 1. 200 cubes
  { const room = await Mini.open(gpu, { screen }), t = performance.now(), loaded = await room.load(S.cubePicture); out["cubes: load, ms"] = Math.round(performance.now() - t); out.shader = loaded.texts["camera 0"].text
    await loaded.show(S.cubeData(0, 200, screen)); zero(); const ms = []; for (let i = 1; i <= 60; i++) { const d = S.cubeData(i / 60, 200, screen), t = performance.now(), done = loaded.show(d); ms.push(performance.now() - t); await done } out["cubes: 60 frames, all rows change: asked for on the GPU"] = now(); out["cubes: script ms, middle, longest"] = [mid(ms), top(ms)]
    counting = false; const r = reference(gpu), d = S.cubeData(1, 200, screen), rows = new Float32Array(200 * 8); d.cubes.forEach((c, i) => rows.set([...c.at, c.turn, ...hex(c.color), c.heat], i * 8))
    const store = V.storage(gpu, rows.byteLength); store.write(rows); const cube = boxOf(gpu)
    const sun = { clip: Mini.sunClip(S.cubeSun, 1024), at: [0, 0, 0, 0] }, eye = eyeOf(d.camera), make = (shader, eye, more) => V.draw(gpu, { shader: prepareShader(shader), cull: "back", geometry: cube, instances: 200, set: { eye, rows: store, ...more } })
    await r.play([[make(dark(cubeText), sun, {})]], [[make(cubeText, eye, { map: r.map.depth, c: r.c, sun })]]); out["cubes: channels apart from hand-written vgpu"] = await apart(loaded.out, r.out); out.cubes = await png(loaded.out)
    await loaded.show(S.cubeData(1, 199, screen)); out["cubes: the same with one cube missing"] = await apart(loaded.out, r.out)
    zero(); await loaded.show(S.cubeData(1, 5000, screen)); out["cubes: from 199 to 5,000 in one frame: asked for"] = now(); counting = true }

  // ======== 2. a world that comes, is dug, and goes away
  live.now = live.most = 0
  const room = await Mini.open(gpu, { screen, patience: 30 }), loaded = await room.load(S.landPicture); let model = { x: 0, glow: 0, chunks: [], critters: [] }
  await loaded.show(S.landData(model, screen)); out["world: buffers held before anything is given, MB"] = MB(live.now)
  const frame = async m => { model = m; const d = S.landData(m, screen), sent = Mini.memory.sent; zero(); const t = performance.now(), done = loaded.show(d), ms = performance.now() - t; await done; return { ms, asked: now(), any: any(asked) + direct, painted: room_(), sent: Mini.memory.sent - sent } }, room_ = () => loaded.r.painted.join(" ")
  // the reference, made from the model as it is
  counting = false; const ref = reference(gpu), cubeOf = boxOf(gpu), layout = [{ arrayStride: 16, attributes: [{ shaderLocation: 0, offset: 0, format: "float32x3" }, { shaderLocation: 1, offset: 12, format: "float32" }] }], prepared = [chunkText, dark(chunkText), critterText, dark(critterText)].map(t => prepareShader(t)); counting = true
  const compare = async () => { counting = false; const d = S.landData(model, screen), sun = { clip: Mini.sunClip(d.sun, 1024), at: [0, 0, 0, 0] }, eye = eyeOf(d.camera), bin = [], store = data => { const b = V.storage(gpu, Math.max(data.byteLength, 32)); b.write(data); bin.push(b); return b }, glow = store(new Float32Array([model.glow, 0, 0, 0])), lists = [[], []]
    for (const { corner, ground: g } of model.chunks) { const n = g.shade.length, v = new Float32Array(n * 4); for (let i = 0; i < n; i++) v.set([g.position[i * 3], g.position[i * 3 + 1], g.position[i * 3 + 2], g.shade[i]], i * 4)
      const vertex = gpu.device.createBuffer({ size: v.byteLength, usage: ["vertex", "copy_dst"] }), index = gpu.device.createBuffer({ size: g.indices.byteLength, usage: ["index", "copy_dst"] }); vertex.write(v); index.write(g.indices); bin.push(vertex, index); const rows = store(new Float32Array([...corner, 1, 0, 0, 0, 0]))
      const make = (shader, set) => V.draw(gpu, { shader, cull: "back", geometry: { vertexBuffers: [vertex.gpu], vertexBufferLayouts: layout, indexBuffer: index.gpu, indexFormat: "uint32", indexCount: g.indices.length }, set }); lists[0].push([make(prepared[1], { eye: sun, rows })]); lists[1].push([make(prepared[0], { eye, rows, map: ref.map.depth, c: ref.c, sun, glow })]) }
    if (model.critters.length) { const rows = new Float32Array(model.critters.length * 8); model.critters.forEach((c, i) => rows.set([...c.at, c.wide, ...hex(c.tint)], i * 8)); const s = store(rows), instances = model.critters.length; lists[0].push([V.draw(gpu, { shader: prepared[3], cull: "back", geometry: cubeOf, instances, set: { eye: sun, rows: s } })]); lists[1].push([V.draw(gpu, { shader: prepared[2], cull: "back", geometry: cubeOf, instances, set: { eye, rows: s, map: ref.map.depth, c: ref.c, sun, glow } })]) }
    await ref.play(...lists); const a = await apart(loaded.out, ref.out); await gpu.settled(); for (const b of bin) b.destroy(); counting = true; return a.channels ? a : 0 }
  const all = []; for (let j = 2; j >= -18; j--) for (let i = -9; i <= 9; i++) all.push([i, j])
  const phases = {}, checks = {}
  const phase = async (name, frames, next) => { const l = []; for (let i = 0; i < frames; i++) l.push(await frame(next(i))); phases[name] = { "script ms, middle, longest": [mid(l.map(f => f.ms)), top(l.map(f => f.ms))], "frames that asked for something": l.filter(f => f.any).length, "blocking compiles": l.reduce((n, f) => n + f.asked.blocking, 0), "buffers, bundles, direct draws": ["buffers", "bundles", "direct"].map(k => l.reduce((n, f) => n + f.asked[k], 0)), "KB sent, middle": +(mid(l.map(f => f.sent)) / 1024).toFixed(1), painted: [...new Set(l.map(f => f.painted || "nothing"))].join(" | "), "MB held": MB(live.now) }; checks[name] = await print(loaded.out) }
  await phase("chunks come, 10 in each frame, 0 to 399", 40, i => ({ ...model, chunks: [...model.chunks, ...all.slice(i * 10, i * 10 + 10).map(c => chunk(...c))] }))
  const critter = (id, t = 0) => { const x = (id * 7919 % 2003) / 2003 * 300 - 150, z = -(id * 104729 % 1999) / 1999 * 300; return Object.freeze({ id, at: [x, 8 + 3 * Math.sin(id + t), z], wide: .6 + id % 5 * .2, tint: [0xff5040, 0x40a0ff, 0xffd040][id % 3] }) }
  await phase("critters come, 0 to 5,000 in 10 frames", 10, i => ({ ...model, critters: [...model.critters, ...Array.from({ length: 500 }, (_, k) => critter(i * 500 + k))] })); out.world = await png(loaded.out)
  await phase("nothing changes", 30, () => ({ ...model }))
  await phase("only a number changes that the sun does not read", 30, i => ({ ...model, glow: (i % 10) / 10 }))
  await phase("the camera walks", 30, i => ({ ...model, x: i * .5 }))
  await phase("one chunk is dug in each frame", 20, i => { dug.add(`${i},-20`); const k = model.chunks.findIndex(c => c.id === `${i >> 4},-2`); return { ...model, chunks: model.chunks.with(k, chunk(i >> 4, -2)) } })
  await phase("1,000 of 5,000 critters move in each frame", 30, i => ({ ...model, critters: model.critters.map((c, k) => k < 1000 ? critter(c.id, i / 5) : c) }))
  await phase("all 5,000 critters move in each frame", 10, i => ({ ...model, critters: model.critters.map(c => critter(c.id, i / 5)) }))
  await phase("everybody leaves, and 60 frames go by", 60, () => ({ ...model, chunks: model.chunks.length > 8 ? model.chunks.slice(0, 8) : model.chunks, critters: model.critters.length > 20 ? model.critters.slice(0, 20) : model.critters }))
  out["world: buffers held at most, MB"] = MB(live.most)
  await phase("and come again", 10, i => ({ ...model, critters: Array.from({ length: (i + 1) * 2000 }, (_, k) => critter(k)) }))
  out.phases = phases; out.checks = checks; const real = model; model = { ...model, critters: model.critters.slice(1) }; out["world: control, one critter missing"] = await compare(); model = real; out["world: apart from hand-written vgpu"] = await compare()

  // ======== 3. mistakes that only the browser can see
  for (const name of Object.keys(S.mistakes)) { const room = await Mini.open(gpu, { screen }); let made; try { const p = S.spoiled(name); made = Mini.lookOf(p) } catch (e) { out[name] = String(e); continue } out[name] = await Mini.check(gpu, made) }
  await gpu.settled(); out.errors = errors; return out
}
