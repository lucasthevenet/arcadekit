// A view for each row, as tiles of one image. Is each tile what an image of its own would be, and does one tile change alone?
import * as V from "vgpu"
import { prepareShader } from "@vgpu/wgsl/prepare"
import * as Mini from "./mini.js"
const cubes = `struct Eye { clip: mat4x4f }
@group(0) @binding(0) var<uniform> eye: Eye;
struct Out { @builtin(position) clip: vec4f, @location(0) color: vec3f }
@vertex fn vs_main(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Out {
  let corners = array<vec2f, 6>(vec2f(-1., -1.), vec2f(1., -1.), vec2f(1., 1.), vec2f(-1., -1.), vec2f(1., 1.), vec2f(-1., 1.));
  let c = corners[v % 6u]; let side = v / 6u; let n = select(-1., 1., side % 2u == 1u); var p = vec3f(c, n); if (side / 2u == 1u) { p = p.yzx; } if (side / 2u == 2u) { p = p.zxy; }
  let f = f32(i); return Out(eye.clip * vec4f(p * .6 + vec3f(sin(f * 2.4), sin(f * 1.3) * .7, cos(f * 1.7)) * 9., 1.), vec3f(f32(side) / 6., fract(f * .37), fract(f * .11)));
}
@fragment fn fs_main(in: Out) -> @location(0) vec4f { return vec4f(in.color, 1.); }`
const wipe = `@vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 1., 1.); }
@fragment fn fs_main() -> @location(0) vec4f { return vec4f(0., 0., 0., 1.); }`
window.go = async () => {
  const gpu = await V.init({ requiredFeatures: ["indirect-first-instance"] }), loose = []; gpu.gpu.addEventListener("uncapturederror", e => loose.push(e.error.message.slice(0, 200)))
  const side = 256, across = 4, many = 12, clear = [0, 0, 0, 1], sheet = V.target(gpu, { size: [side * across, side * 3], format: "rgba8unorm", depth: "depth32float", clearColor: clear }), read = t => t.color.read({ mipLevel: 0, region: "all" })
  const eyeAt = k => ({ clip: Mini.sunClip({ sun: [Math.sin(k), 1, Math.cos(k)], around: [0, 0, 0], reach: 12 }, side) }), scene = prepareShader(cubes), one = prepareShader(wipe)
  const make = (target, at) => { const eye = gpu.device.createBuffer({ size: 64, usage: ["uniform", "copy_dst"] }); eye.write(new Float32Array(at.clip)); const draw = V.draw(gpu, { shader: scene, cull: "none", vertices: 36, instances: 80, set: { eye } }); return { eye, target, bundle: V.bundle(gpu, { target }, p => { p.draw(draw) }) } }
  const tiles = Array.from({ length: many }, (_, k) => make(sheet, eyeAt(k))), alone = Array.from({ length: many }, (_, k) => make(V.target(gpu, { size: [side, side], format: "rgba8unorm", depth: "depth32float", clearColor: clear }), eyeAt(k)))
  const blank = V.draw(gpu, { shader: one, vertices: 3, depth: { write: true, compare: "always" } }), clean = V.bundle(gpu, { target: sheet }, p => { p.draw(blank) })
  const box = k => ({ x: k % across * side, y: Math.floor(k / across) * side, width: side, height: side })
  const paint = list => V.frame(gpu, f => { for (const k of list) { const b = box(k); f.pass({ target: sheet, clear: false, viewport: b, scissor: [b.x, b.y, side, side] }, p => p.bundles(clean, tiles[k].bundle)) } })
  const own = list => V.frame(gpu, f => { for (const k of list) f.pass(alone[k].target, p => p.bundles(alone[k].bundle)) }), all = [...Array(many).keys()]
  const apart = async () => { const s = await read(sheet), out = []; for (const k of all) { const o = await read(alone[k].target), b = box(k); let n = 0; for (let y = 0; y < side; y++) for (let x = 0; x < side * 4; x++) if (s[((b.y + y) * side * across + b.x) * 4 + x] !== o[y * side * 4 + x]) n++; out.push(n) } return out }
  const out = {}; paint(all); own(all); await gpu.settled(); const o = await read(alone[0].target); let lit = 0; for (let i = 0; i < o.length; i += 4) if (o[i + 1] || o[i + 2]) lit++; out["pixels with a cube in tile 0, of 65,536"] = lit
  out["channels apart, tile by tile"] = await apart()
  const next = eyeAt(5.5); tiles[5].eye.write(new Float32Array(next.clip)); out["control: tile 5 looks elsewhere, not painted again in its own image"] = (paint([5]), await gpu.settled(), await apart()); alone[5].eye.write(new Float32Array(next.clip)); own([5]); await gpu.settled(); out["both painted again, the others left alone"] = await apart()
  out.errors = loose; return out
}
