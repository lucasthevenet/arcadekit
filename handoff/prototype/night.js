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

window.go = async () => {
  const out = {}, errors = [], gpu = await V.init({ requiredFeatures: ["indirect-first-instance"] }); gpu.gpu.addEventListener("uncapturederror", e => errors.push(e.error.message.slice(0, 300)))
  const all = []; for (let j = 2; j >= -9; j--) for (let i = -5; i <= 5; i++) all.push([i, j]); const chunks = all.map(c => chunk(...c))
  const lampsOf = n => Array.from({ length: n }, (_, id) => ({ id, at: [(id * 7919 % 2003) / 2003 * 320 - 160, 9 + id % 4, 40 - (id * 104729 % 1999) / 1999 * 300], far: 9 + id % 5, tint: [0xffb060, 0x60a0ff, 0xff6060, 0x80ff90][id % 4] }))
  const walker = (id, t) => ({ id, at: [Math.sin(id * 2.4 + t) * 60, 10 + id % 3, -50 + Math.cos(id * 1.7 + t) * 50], wide: 3, tint: 0xffd040 })
  const pages = {}; for (const [name, o] of [["grid, split", {}], ["every lamp for every pixel", { cells: false }], ["one shadow map", { split: false }]]) { const room = await Mini.open(gpu, { screen, ...o }); pages[name] = await room.load(S.nightPicture) }
  const play = async (page, lamps, frames, walk) => { const l = [], script = []; let d; for (let i = 0; i < frames; i++) { d = S.nightData(chunks, Array.from({ length: 20 }, (_, id) => walker(id, walk ? i / 20 : 0)), lamps, screen); const t = performance.now(), done = page.show(d); script.push(performance.now() - t); await done; l.push(performance.now() - t) } return { "until the frame was done, ms, middle of the last half": mid(l.slice(frames >> 1)), "script ms": mid(script.slice(frames >> 1)), painted: page.r.painted.join(" + ") } }
  const lamps = lampsOf(1000)
  const say = (k, v) => { out[k] = v; console.log(k, JSON.stringify(v)) }, G = pages["grid, split"], E = pages["every lamp for every pixel"], O = pages["one shadow map"]
  // the same picture, whichever way. The people walk for 40 pictures, so that the town has come to rest in the split map
  say("walk", (await play(G, lamps, 40, true)).painted); await play(O, lamps, 40, true); const last = Array.from({ length: 20 }, (_, id) => walker(id, 39 / 20)); say("every lamp, one picture, ms", await (async () => { const t = performance.now(); await E.show(S.nightData(chunks, last, lamps, screen)); await read(E.out); return Math.round(performance.now() - t) })())
  say("channels apart, grid against every lamp", await apart(G.out, E.out)); say("channels apart, two shadow maps against one", await apart(G.out, O.out)); out.world = await png(G.out)
  const g = [...G.r.grids.values()][0]; say("cells, and lamps in all cells", [g.count, g.entries])
  await O.show(S.nightData(chunks, last, lamps.slice(1), screen)); say("control: one lamp of 1,000 missing", await apart(G.out, O.out)); await O.show(S.nightData(chunks, last.slice(1), lamps, screen)); say("control: one walker of 20 missing", await apart(G.out, O.out))
  for (const n of [0, 100, 1000, 4000]) say(`${n} lamps, grid`, await play(G, lampsOf(n), 6, false))
  for (const n of [0, 100, 1000]) say(`${n} lamps, every lamp for every pixel`, await play(E, lampsOf(n), 2, false))
  for (const name of ["grid, split", "one shadow map", "one shadow map", "grid, split"]) say(`20 walk, no lamps, ${name}${Object.keys(out).length}`, await play(pages[name], [], 50, true))
  await gpu.settled(); out.errors = errors; return out
}
