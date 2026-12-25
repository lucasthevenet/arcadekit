// A small renderer for a part of c/api.ts, on vgpu 0.6. The game says what there is, who looks and what it looks like.
// Everything else is derived here: bindings, structs, the order of work, which eye is a shadow map, what rests, what is
// left out, and all memory. Nothing takes a size.
import * as V from "./bare.js"
import { prepareShader } from "./bare.js"

const up = (n, by) => Math.ceil(n / by) * by
const linear = c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
const three = v => Array.isArray(v) ? v : [v.x, v.y, v.z]
const kinds = {
  f32: ["f32", 4, 4], u32: ["u32", 4, 4], angle: ["f32", 4, 4], vec2f: ["vec2f", 8, 8], vec3f: ["vec3f", 16, 12],
  vec4f: ["vec4f", 16, 16], quat: ["vec4f", 16, 16], color: ["vec3f", 16, 12]
}
const numbers = {
  color: c => { const n = typeof c === "string" ? parseInt(c.slice(1), 16) : c; return [n >> 16, n >> 8 & 255, n & 255].map(v => linear(v / 255)) },
  vec3f: three, f32: n => [n], angle: n => [n], u32: n => [n], vec2f: v => v, vec4f: v => v, quat: v => v
}
function layoutOf(fields) {
  const where = {}; let at = 0, most = 4
  for (const [name, kind] of Object.entries(fields)) { const [, align, size] = kinds[kind]; at = up(at, align); where[name] = at; at += size; most = Math.max(most, align) }
  return { where, stride: Math.max(up(at, most), 4), fields, text: Object.entries(fields).map(([n, k]) => `${n}: ${kinds[k][0]}`).join(", ") || "none_: u32" }
}
const curve = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255))
const put = {
  f32: (f, w, at, v) => { f[at] = v }, angle: (f, w, at, v) => { f[at] = v }, u32: (f, w, at, v) => { w[at] = v }, vec2f: (f, w, at, v) => { f[at] = v[0]; f[at + 1] = v[1] },
  vec3f: (f, w, at, v) => { if (v.length) { f[at] = v[0]; f[at + 1] = v[1]; f[at + 2] = v[2] } else { f[at] = v.x; f[at + 1] = v.y; f[at + 2] = v.z } },
  vec4f: (f, w, at, v) => { f[at] = v[0]; f[at + 1] = v[1]; f[at + 2] = v[2]; f[at + 3] = v[3] }, quat: (f, w, at, v) => put.vec4f(f, w, at, v),
  color: (f, w, at, c) => { const n = typeof c === "string" ? parseInt(c.slice(1), 16) : c; f[at] = curve[n >> 16]; f[at + 1] = curve[n >> 8 & 255]; f[at + 2] = curve[n & 255] }
}
const pack = (layout, floats, words, base, row) => {
  const cells = layout.cells ??= Object.keys(layout.fields).map(name => ({ name, at: layout.where[name] >> 2, put: put[layout.fields[name]] }))
  for (let i = 0; i < cells.length; i++) { const c = cells[i]; c.put(floats, words, (base >> 2) + c.at, row[c.name]) }
}

// ---- names. Each hole knows what it needs, and says so to the shader it stands in
export const wgsl = (strings, ...holes) => {
  const site = new Error().stack.split("\n")[2]?.trim() ?? "", name = /^\s*fn (\w+)/.exec(strings[0])?.[1]
  return { piece: true, strings, holes, name, site }
}
const constant = h => typeof h === "number" ? (Number.isInteger(h) ? `${h}.` : `${h}`) : `vec${h.length}f(${h.join(", ")})`
class Shader {
  binds = new Map(); structs = new Map(); own = new Map(); uses = new Set(); lists = new Set(); images = new Set(); wants = new Set(); lines = []
  say(h) {
    if (typeof h === "number" || Array.isArray(h)) return constant(h)
    if (!h.piece) return h.emit(this)
    if (!h.name) return `(${this.text(h)})`
    if (!this.own.has(h)) {
      let name = h.name; for (let i = 2; [...this.own.values()].some(o => o.name === name); i++) name = `${h.name}${i}`
      const own = { name, text: "" }; this.own.set(h, own); own.text = this.text(h).replace(/^\s*fn \w+/, `fn ${name}`); own.site = h.site
    }
    return this.own.get(h).name
  }
  text(piece) { return piece.strings.reduce((t, s, i) => t + this.say(piece.holes[i - 1]) + s) }
  /** Statements that return, or an expression. */
  body(piece) { const t = this.text(piece); return /\breturn\b/.test(t) ? t : `return ${t.trim()};` }
  bind(name, declared, value) { this.binds.set(name, { declared, value }); return name }
  help(name, text) { if (!this.own.has(name)) this.own.set(name, { name, text }); return name }
  finish(parts) {
    const all = [...[...this.structs].map(([n, t]) => ({ text: `struct ${n} { ${t} }` })), ...[...this.binds].map(([n, { declared }], i) => ({ text: `@group(0) @binding(${i}) ${declared.replace("$", n)};` })), ...parts, ...this.own.values()]
    let at = 1; for (const { text, site } of all) { const n = text.split("\n").length; this.lines.push({ from: at, to: at + n, site }); at += n }
    return all.map(p => p.text).join("\n")
  }
}
const eyeStruct = "clip: mat4x4f, at: vec4f, toward: vec4f"
const eyeIn = (s, eye) => { s.structs.set("Eye_", eyeStruct); return s.bind(`${eye.name}_eye`, "var<uniform> $: Eye_", r => r.eyes.get(eye).uniform) }
const hole = (emit, more) => Object.assign({ emit }, more)

export const eye = (o = {}) => ({ is: "eye", ...o })
export const list = (fields, from = x => x) => ({ is: "list", fields, from })
export const mesh = (corners, data) => ({ is: "mesh", corners, data })
export const square = () => mesh({ position: "vec3f", normal: "vec3f", uv: "vec2f" }, { position: new Float32Array([-.5, -.5, 0, .5, -.5, 0, .5, .5, 0, -.5, .5, 0]), normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), uv: new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]), indices: new Uint16Array([0, 1, 2, 0, 2, 3]) })
export function box(size = 1) {
  const [w, h, d] = (typeof size === "number" ? [size, size, size] : three(size)).map(n => n / 2), position = [], normal = [], uv = [], indices = []
  for (let axis = 0; axis < 3; axis++) for (const s of [1, -1]) {
    const n = [0, 0, 0]; n[axis] = s; const u = [0, 0, 0]; u[(axis + 1) % 3] = s; const v = [0, 0, 0]; v[(axis + 2) % 3] = 1; const first = position.length / 3
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { position.push(...[w, h, d].map((e, i) => e * (n[i] + a * u[i] + b * v[i]))); normal.push(...n); uv.push(a / 2 + .5, .5 - b / 2) }
    indices.push(first, first + 1, first + 2, first, first + 2, first + 3)
  }
  return mesh({ position: "vec3f", normal: "vec3f", uv: "vec2f" }, { position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), indices: new Uint16Array(indices) })
}
export function given(declared) {
  const numbersOf = {}, world = { declared }
  for (const [name, d] of Object.entries(declared)) { if (typeof d === "string") numbersOf[name] = d; else if (!d.is) for (const k in d) numbersOf[`${name}_${k}`] = d[k] }
  const layout = layoutOf(numbersOf), value = name => hole(s => { s.structs.set("World_", layout.text); s.uses.add(name); s.bind("world_", "var<storage, read> $: World_", r => r.world); return `world_.${name}` })
  for (const [name, d] of Object.entries(declared)) {
    if (typeof d === "string") world[name] = value(name)
    else if (!d.is) world[name] = Object.fromEntries(Object.keys(d).map(k => [k, value(`${name}_${k}`)]))
    else if (d.is === "list") world[name] = { is: "rows", name, declared: d }
    else if (d.is === "eye") {
      const e = { is: "eye", name, options: d }
      world[name] = Object.assign(e, hole(s => { s.images.add(e); s.bind(`${name}_seen`, "var $: texture_2d<f32>", r => r.eyes.get(e).target.color); s.bind("soft_", "var $: sampler", r => r.soft)
        return s.help(`${name}_look`, `fn ${name}_look(uv: vec2f) -> vec4f { return textureSampleLevel(${name}_seen, soft_, uv, 0.); }`) }))
      e.toward = hole(s => { const u = eyeIn(s, e); s.wants.add(e); return s.help(`${name}_toward`, `fn ${name}_toward(p: vec3f) -> vec3f { return select(normalize(${u}.at.xyz - p), ${u}.toward.xyz, ${u}.toward.w > 0.); }`) })
      e.lit = hole(s => { const u = eyeIn(s, e); s.wants.add(e); s.images.add(e); s.bind(`${name}_far`, "var $: texture_depth_2d", r => r.eyes.get(e).target.depth); s.bind(`${name}_moving`, "var $: texture_depth_2d", r => r.eyes.get(e).moving.depth); s.bind("compare_", "var $: sampler_comparison", r => r.compare)
        return s.help(`${name}_lit`, `fn ${name}_lit(p: vec3f, n: vec3f) -> f32 { let texel = 2. / (length(vec3f(${u}.clip[0].x, ${u}.clip[1].x, ${u}.clip[2].x)) * f32(textureDimensions(${name}_far).x)); let q = ${u}.clip * vec4f(p + n * texel * 1.5, 1.); let uv = q.xy / q.w * vec2f(.5, -.5) + .5; let d = q.z / q.w - .0005; let t = min(textureGatherCompare(${name}_far, compare_, uv, d), textureGatherCompare(${name}_moving, compare_, uv, d)); let f = fract(uv * vec2f(textureDimensions(${name}_far)) - .5); let l = mix(mix(t.w, t.z, f.x), mix(t.x, t.y, f.x), f.y); return select(l, 1., any(uv != saturate(uv))); }`) })
    }
  }
  world.layout = layout; return world
}
let sums = 0
export function sum(list, takes, body) {
  if (typeof takes === "function") { body = takes; takes = {} }
  const id = ++sums, fields = Object.fromEntries(Object.entries(list.declared.fields).filter(([, f]) => typeof f === "string")), row = layoutOf(fields), flat = fields.at === "vec2f"
  const each = Object.fromEntries(Object.keys(fields).map(n => [n, hole(() => `l_.${n}`)])), names = Object.keys(takes)
  return hole(s => {
    const type = `Row_${list.name}`; s.structs.set(type, row.text); s.lists.add(list)
    s.bind(`${list.name}_rows`, `var<storage, read> $: array<${type}>`, r => r.lists.get(list).room.gpu); s.bind(`${list.name}_cells`, "var<storage, read> $: array<u32>", r => r.cellsOf(list).room.gpu)
    const sign = names.map(n => `, ${n}_: ${kinds[takes[n]][0]}`).join(""), pass = names.map(n => `, ${n}_`).join(""), g = `${list.name}_cells`
    s.help(`sum${id}_one`, `fn sum${id}_one(l_: ${type}, at_: vec3f${sign}) -> vec3f { ${s.body(body({ each, at: hole(() => flat ? "at_.xy" : "at_"), ...Object.fromEntries(names.map(n => [n, hole(() => `${n}_`)])) }))} }`)
    return s.help(`sum${id}_`, `fn sum${id}_(at_: vec3f${sign}) -> vec3f { var total = vec3f(0.); let low = bitcast<vec3f>(vec3u(${g}[0], ${g}[1], ${g}[2])); let wide = bitcast<vec3f>(vec3u(${g}[3], ${g}[4], ${g}[5])); let many = vec3i(vec3u(${g}[6], ${g}[7], ${g}[8]));
      let c = vec3i(floor((at_ - low) / wide)); if (any(c < vec3i(0)) || any(c >= many)) { return total; } let k = u32(c.x + many.x * (c.y + many.y * c.z)) + 9u;
      for (var i = ${g}[k]; i < ${g}[k + 1u]; i++) { let l = ${list.name}_rows[${g}[i]]; if (distance(at_, ${flat ? "vec3f(l.at, at_.z)" : "l.at"}) < l.reach) { total += sum${id}_one(l, at_${pass}); } } return total; }`)
  })
}
/** Which rows reach into which part of the world. Worked out when a row has changed, on the processor in this version. */
class Cells {
  constructor(r, list) { this.list = list; this.room = new Room(r, "cells"); this.r = r }
  update() {
    const l = this.list; if (this.seen === l.version) return; this.seen = l.version; const n = l.things.length, { stride, where } = l.row, w = stride >> 2, a = where.at >> 2, e = where.reach >> 2, f = l.floats
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity]; let mean = 0
    for (let i = 0; i < n; i++) { const reach = f[i * w + e]; mean += reach / n; for (let k = 0; k < 3; k++) { const v = f[i * w + a + k]; low[k] = Math.min(low[k], v - reach); high[k] = Math.max(high[k], v + reach) } }
    const many = low.map((v, k) => !n ? 0 : this.r.cells ? Math.max(1, Math.min(48, Math.ceil((high[k] - v) / mean))) : 1), wide = low.map((v, k) => n ? (high[k] - v) / many[k] * 1.0001 : 1), total = many[0] * many[1] * many[2], starts = new Uint32Array(total + 1)
    const each = go => { for (let i = 0; i < n; i++) { const reach = f[i * w + e], from = [], to = []; for (let k = 0; k < 3; k++) { const v = f[i * w + a + k]; from[k] = Math.floor((v - reach - low[k]) / wide[k]); to[k] = Math.min(many[k] - 1, Math.floor((v + reach - low[k]) / wide[k])) }
      for (let z = from[2]; z <= to[2]; z++) for (let y = from[1]; y <= to[1]; y++) for (let x = from[0]; x <= to[0]; x++) go(x + many[0] * (y + many[1] * z), i) } }
    each(c => { starts[c + 1]++ }); for (let c = 0; c < total; c++) starts[c + 1] += starts[c]; const base = 9 + total + 1, out = new Uint32Array(base + starts[total]), next = starts.slice(); new Float32Array(out.buffer).set([...(n ? low : [0, 0, 0]), ...wide]); out.set(many, 6)
    for (let c = 0; c <= total; c++) out[9 + c] = base + starts[c]; each((c, i) => { out[base + next[c]++] = i }); this.room.fit(out.byteLength); this.room.write(out); this.entries = starts[total]; this.count = total
  }
}
export const thing = o => ({ is: "thing", moves: 0, ...o })
export const paint = o => { const p = { is: "paint", ...o }; return Object.assign(p, hole(s => { s.images.add(p); s.bind(`${o.name}_seen`, "var $: texture_2d<f32>", r => r.paints.get(p).target.color); s.bind("soft_", "var $: sampler", r => r.soft)
  return s.help(`${o.name}_look`, `fn ${o.name}_look(uv: vec2f) -> vec4f { return textureSampleLevel(${o.name}_seen, soft_, uv, 0.); }`) })) }
export const picture = o => ({ is: "picture", ...o })

// ---- one shader for a thing in an eye, written from its holes
function look(t, eye, coloured) {
  const s = new Shader(), fields = t.each ? Object.fromEntries(Object.entries(t.each.declared.fields).filter(([, f]) => typeof f === "string")) : {}
  const row = layoutOf(fields), shape = typeof t.shape === "string" ? t.each.declared.fields[t.shape] : t.shape, corners = shape.corners
  s.structs.set("Row_", row.text); s.structs.set("Eye_", eyeStruct); s.structs.set("Mesh_", Object.entries(corners).map(([n, k]) => `${n}: ${kinds[k][0]}`).join(", "))
  s.bind("eye_", "var<uniform> $: Eye_", r => r.eyes.get(eye).uniform); s.bind("rows_", "var<storage, read> $: array<Row_>", (r, set) => set.rows()); s.bind("seen_", "var<storage, read> $: array<u32>", (r, set) => set.seen.gpu)
  const passed = new Set(), each = Object.fromEntries(Object.keys(fields).map(n => [n, hole(() => `row_.${n}`)]))
  const meshIn = pixel => Object.fromEntries(Object.keys(corners).map(n => [n, hole(() => { if (pixel) passed.add(n); return `mesh_.${n}` })]))
  const simple = Object.fromEntries(["at", "normal", "way", "away", "index", "uv"].map(n => [n, hole(() => `${n}_`)]))
  const has = n => n in fields, lit = coloured ? s.body(t.color({ ...simple, each, mesh: meshIn(true) })) : ""
  const turn = has("turn") ? (fields.turn === "angle" ? "let c = cos(row_.turn); let s = sin(row_.turn); let q = vec3f(p.x * c + p.z * s, p.y, p.z * c - p.x * s);" : "let q = p + 2. * cross(row_.turn.xyz, cross(row_.turn.xyz, p) + row_.turn.w * p);") : "let q = p;"
  s.help("turn_", `fn turn_(p: vec3f) -> vec3f { ${turn} return q; }`)
  s.help("place_", `fn place_(p: vec3f) -> vec3f { return turn_(p${has("size") ? " * row_.size" : ""})${has("at") ? " + row_.at" : ""}; }`)
  const corner = t.corner ? s.body(t.corner({ ...simple, each, mesh: meshIn(false), place: hole(() => "place_"), turn: hole(() => "turn_") })) : "return place_(mesh_.position);"
  const own = "normal" in corners, names = Object.keys(corners), keep = [...passed], alpha = t.blend ? "vec4f" : "vec3f"
  const text = s.finish([
    { text: `var<private> row_: Row_; var<private> mesh_: Mesh_; var<private> index_: u32; var<private> at_: vec3f; var<private> normal_: vec3f; var<private> way_: vec3f; var<private> away_: f32; var<private> uv_: vec2f;` },
    { text: `struct Between_ { @builtin(position) clip: vec4f, @location(0) at: vec3f, @location(1) normal: vec3f, @location(2) @interpolate(flat) index: u32${keep.map((n, i) => `, @location(${i + 3}) ${n}: ${kinds[corners[n]][0]}`).join("")} }` },
    { text: `fn corner_() -> vec3f { ${corner} }`, site: t.corner && "corner" },
    ...(coloured ? [{ text: `fn color_() -> ${alpha} { ${lit} }`, site: "color" }] : []),
    { text: `@vertex fn vs_main(${names.map((n, i) => `@location(${i}) ${n}: ${kinds[corners[n]][0]}`).join(", ")}, @builtin(instance_index) i: u32) -> Between_ { index_ = seen_[i]; row_ = rows_[index_]; mesh_ = Mesh_(${names.join(", ")}); normal_ = ${own ? "turn_(normal)" : "vec3f(0.)"}; let p = corner_(); return Between_(eye_.clip * vec4f(p, 1.), p, normal_, index_${keep.map(n => `, ${n}`).join("")}); }` },
    { text: coloured
      ? `@fragment fn fs_main(v: Between_) -> @location(0) vec4f { index_ = v.index; row_ = rows_[index_]; at_ = v.at; ${keep.map(n => `mesh_.${n} = v.${n};`).join(" ")} let to = v.at - eye_.at.xyz; away_ = length(to); way_ = to / max(away_, 1e-6); ${own ? "normal_ = normalize(v.normal);" : "let f = normalize(cross(dpdx(v.at), dpdy(v.at))); normal_ = select(f, -f, dot(f, way_) > 0.);"} let c = color_(); return ${t.blend ? "vec4f(c.rgb * c.a, c.a)" : "vec4f(c, 1.)"}; }`
      : `@fragment fn fs_main() -> @location(0) vec4f { return vec4f(0.); }` }
  ])
  return { text, shader: s, row, corners }
}

// ---- memory. Every buffer grows and shrinks here, and nobody else makes one
const tally = { made: 0, bytes: 0, most: 0, sent: 0 }
export const memory = tally
class Room {
  constructor(r, name, indirect = false) { Object.assign(this, { r, name, indirect, gpu: null, size: 0, calm: 0, version: 0 }) }
  /** True if it is another buffer now, with nothing in it. */
  fit(bytes) {
    if (!bytes) bytes = 16
    let want = this.size; if (bytes > this.size) want = Math.max(this.size * 2, up(bytes, 256)); else if (bytes < this.size / 4) { if (++this.calm > this.r.patience) want = up(bytes * 2, 256) } else this.calm = 0
    if (want === this.size) return false
    if (this.gpu) this.r.later(this.gpu); this.gpu = V.storage(this.r.gpu, want, { indirect: this.indirect }); this.size = want; this.calm = 0; this.version++; return true
  }
  write(data, at = 0) { this.gpu.write(data, at); tally.sent += data.byteLength }
}
class List {
  constructor(r, name, declared) {
    this.r = r; this.from = declared.from; this.row = layoutOf(Object.fromEntries(Object.entries(declared.fields).filter(([, f]) => typeof f === "string")))
    this.meshes = Object.entries(declared.fields).filter(([, f]) => f.is === "mesh").map(([n]) => n)
    this.room = new Room(r, name); this.cpu = new ArrayBuffer(0); this.things = []; this.ids = []; this.slots = new Map(); this.shapes = []; this.version = 0; this.last = undefined; this.stamp = 0; this.stamps = []; this.changed = []
  }
  set(slot, thing) {
    const { stride } = this.row, need = (slot + 1) * stride
    if (this.cpu.byteLength < need) { const next = new ArrayBuffer(Math.max(need, this.cpu.byteLength * 2)); new Uint8Array(next).set(new Uint8Array(this.cpu)); this.cpu = next; this.floats = new Float32Array(next); this.words = new Uint32Array(next) }
    const row = this.from(thing); pack(this.row, this.floats, this.words, slot * stride, row)
    this.things[slot] = thing; if (this.meshes.length) this.shapes[slot] = row; this.changed.push(slot)
  }
  give(things) {
    this.changed.length = 0; things ??= []
    if (things !== this.last) {
      const stamp = ++this.stamp, was = this.things.length
      for (let i = 0; i < things.length; i++) {
        const thing = things[i]; let slot
        if (this.things[i] === thing) slot = i
        else if (thing.id !== undefined && this.ids[i] === thing.id) { slot = i; this.set(i, thing) }
        else { const id = thing.id ?? i; slot = this.slots.get(id); if (slot === undefined) { slot = this.things.length; this.slots.set(id, slot); this.ids[slot] = id } if (this.things[slot] !== thing) this.set(slot, thing) }
        this.stamps[slot] = stamp
      }
      for (let slot = 0; slot < this.things.length; slot++) while (slot < this.things.length && this.stamps[slot] !== stamp) {
        const last = this.things.length - 1; this.slots.delete(this.ids[slot])
        if (slot !== last) { const { stride } = this.row; new Uint8Array(this.cpu).copyWithin(slot * stride, last * stride, (last + 1) * stride); this.things[slot] = this.things[last]; this.ids[slot] = this.ids[last]; this.shapes[slot] = this.shapes[last]; this.stamps[slot] = this.stamps[last]; this.slots.set(this.ids[slot], slot); this.changed.push(slot) }
        this.things.length = this.ids.length = last; this.shapes.length = Math.min(this.shapes.length, last); this.stamps.length = last
      }
      this.last = things; if (this.changed.length || was !== this.things.length) this.version++
    }
    const n = this.things.length, { stride } = this.row, fresh = this.room.fit(n * stride)
    if (fresh) { if (n) this.room.write(new Uint8Array(this.cpu, 0, n * stride)) }
    else if (this.changed.length) {
      let l = this.changed, sorted = true; for (let i = 0; i < l.length && sorted; i++) sorted = l[i] < n && (!i || l[i] > l[i - 1]); if (!sorted) l = l.filter(s => s < n).sort((a, b) => a - b)
      if (l.length > n / 2) this.room.write(new Uint8Array(this.cpu, 0, n * stride)); else for (let i = 0; i < l.length;) { let j = i; while (j + 1 < l.length && l[j + 1] - l[j] <= 4) j++; this.room.write(new Uint8Array(this.cpu, l[i] * stride, (l[j] - l[i] + 1) * stride), l[i] * stride); i = j + 1 }
    }
  }
}
const space = most => { let free = [[0, most]]; return {
  take(n) { const i = free.findIndex(f => f[1] >= n); if (i < 0) return -1; const at = free[i][0]; free[i][0] += n; free[i][1] -= n; if (!free[i][1]) free.splice(i, 1); return at },
  give(at, n) { free.push([at, n]); free.sort((a, b) => a[0] - b[0]); for (let i = free.length - 1; i > 0; i--) if (free[i - 1][0] + free[i - 1][1] === free[i][0]) { free[i - 1][1] += free[i][1]; free.splice(i, 1) } }
} }
const seats = 64
class Shapes {
  constructor(r, corners) { this.r = r; this.corners = corners; this.at = new Map(); this.blocks = []; let o = 0; this.attributes = Object.entries(corners).map(([, k], i) => { const n = kinds[k][2] / 4, a = { shaderLocation: i, offset: o, format: n > 1 ? `float32x${n}` : "float32" }; o += n * 4; return a }); this.stride = o }
  use(data) {
    let m = this.at.get(data); if (m) { m.users++; return m }
    const names = Object.keys(this.corners), sizes = names.map(n => kinds[this.corners[n]][2] / 4), count = data.position.length / sizes[names.indexOf("position")], packed = new Float32Array(count * this.stride / 4)
    let reach = 0, o = 0; names.forEach((n, k) => { const from = data[n], w = sizes[k]; for (let i = 0; i < count; i++) for (let c = 0; c < w; c++) packed[i * this.stride / 4 + o + c] = from[i * w + c]; o += w })
    for (let i = 0; i < count; i++) reach = Math.max(reach, Math.hypot(data.position[i * 3], data.position[i * 3 + 1], data.position[i * 3 + 2]))
    const need = [packed.byteLength, data.indices.length * 4]; let block, c = -1, x = -1
    for (const b of this.blocks) if (b && b.free.length) { c = b.corners.take(count); if (c < 0) continue; x = b.indices.take(data.indices.length); if (x < 0) { b.corners.give(c, count); continue } block = b; break }
    if (!block) {
      const first = !this.blocks.some(Boolean), bytes = Math.max(first ? 1 << 18 : 1 << 22, need[0], need[1]), device = this.r.gpu.device
      block = { id: ++this.r.count, corners: space(Math.floor(bytes / this.stride)), indices: space(Math.max(bytes >> 3, need[1] >> 2)), free: Array.from({ length: seats }, (_, i) => seats - 1 - i), meshes: 0, calm: 0 }
      block.vertex = device.createBuffer({ size: bytes, usage: ["vertex", "copy_dst"] }); block.index = device.createBuffer({ size: Math.max(bytes >> 1, need[1]), usage: ["index", "copy_dst"] })
      const hole = this.blocks.indexOf(null); if (hole < 0) this.blocks.push(block); else this.blocks[hole] = block
      c = block.corners.take(count); x = block.indices.take(data.indices.length)
    }
    const indices = data.indices instanceof Uint32Array ? data.indices : Uint32Array.from(data.indices)
    block.vertex.write(packed, c * this.stride); block.index.write(indices, x * 4); tally.sent += packed.byteLength + indices.byteLength; block.meshes++
    m = { data, block, seat: block.free.pop(), c, x, corners: count, indices: indices.length, reach, users: 1 }; this.at.set(data, m); return m
  }
  drop(m) { if (--m.users) return; this.at.delete(m.data); m.block.corners.give(m.c, m.corners); m.block.indices.give(m.x, m.indices); m.block.free.push(m.seat); m.block.meshes-- }
  /** Blocks that stayed empty go back. */
  rest() { this.blocks.forEach((b, i) => { if (!b) return; b.calm = b.meshes ? 0 : b.calm + 1; if (b.calm > this.r.patience) { this.r.later(b.vertex); this.r.later(b.index); this.blocks[i] = null } }) }
  order(m) { return this.blocks.indexOf(m.block) * seats + m.seat }
}
/** What a thing has for all eyes: which order each row belongs to, and where the rows of an order begin. */
class Copies {
  constructor(r, t, store) { this.r = r; this.t = t; this.store = store; this.list = t.each && r.lists.get(t.each); this.of = new Room(r, "of"); this.meshOf = []; this.version = 0; this.seenVersion = -1; this.orders = new Uint32Array(0) }
  update() {
    const { t, list, store } = this, n = list ? list.things.length : 1, field = typeof t.shape === "string"
    if (list && this.seenVersion === list.version) return; this.seenVersion = list ? list.version : 0
    if (!field && this.n === n) return
    if (field && this.n === n && list.changed.every(s => s >= n || (list.shapes[s]?.[t.shape] ?? null) === (this.meshOf[s]?.data ?? null))) return
    if (field) {
      const slots = new Set(list.changed); for (let s = n; s < this.meshOf.length; s++) slots.add(s); for (let s = this.meshOf.length; s < n; s++) slots.add(s)
      const fresh = [...slots].map(s => [s, s < n && list.shapes[s]?.[t.shape] ? store.use(list.shapes[s][t.shape]) : null]); for (const [s] of fresh) if (this.meshOf[s]) store.drop(this.meshOf[s])
      for (const [s, m] of fresh) this.meshOf[s] = m; this.meshOf.length = n
    } else this.one ??= store.use(t.shape.data)
    const total = store.blocks.length * seats, counts = new Uint32Array(total + 1), of = new Uint32Array(Math.max(n, 1)); this.orders = new Uint32Array(total * 5); this.reach = new Float32Array(Math.max(total, 1)); this.blocks = new Set()
    const seat = m => { const o = store.order(m); this.orders.set([m.indices, 0, m.x, m.c, 0], o * 5); this.reach[o] = m.reach; this.blocks.add(m.block); return o }
    if (field) for (let s = 0; s < n; s++) { const m = this.meshOf[s]; if (m) { of[s] = seat(m); counts[of[s]]++ } else of[s] = 0xffffffff }
    else { const o = seat(this.one); of.fill(o); counts[o] = n }
    let start = 0; for (let o = 0; o < total; o++) { this.orders[o * 5 + 4] = start; start += counts[o] }
    this.n = n; this.of.fit(of.byteLength); this.of.write(of); this.version++
  }
}
const cull = `struct Task { planes: array<vec4f, 6>, count: u32, moves: f32, at: u32, size: u32, stride: u32, orders: u32 }
  struct Order { count: u32, copies: atomic<u32>, first: u32, base: u32, start: u32 }
  @group(0) @binding(0) var<storage, read> task: Task; @group(0) @binding(1) var<storage, read> rows: array<f32>; @group(0) @binding(2) var<storage, read> of_: array<u32>;
  @group(0) @binding(3) var<storage, read> reach: array<f32>; @group(0) @binding(4) var<storage, read_write> orders: array<Order>; @group(0) @binding(5) var<storage, read_write> seen: array<u32>;
  @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let i = id.x; if (i >= task.count) { return; } let o = of_[i]; if (o == 0xffffffffu) { return; }
    var at = vec3f(0.); var size = 1.; let r = i * task.stride; if (task.at != 0xffffffffu) { at = vec3f(rows[r + task.at], rows[r + task.at + 1], rows[r + task.at + 2]); } if (task.size != 0xffffffffu) { size = rows[r + task.size]; }
    let far = (reach[o] + task.moves) * size; for (var p = 0; p < 6; p++) { if (dot(task.planes[p].xyz, at) + task.planes[p].w < -far) { return; } }
    seen[orders[o].start + atomicAdd(&orders[o].copies, 1u)] = i; }`
/** A thing as one eye sees it. */
class Set_ {
  constructor(r, t, eye, coloured) {
    Object.assign(this, { r, t, eye, made: look(t, eye, coloured), bundles: new Map() }); this.source = prepareShader(this.made.text)
    this.store = r.shapes(this.made.corners); this.copies = r.copies(t, this.store); this.seen = new Room(r, "seen"); this.orders = new Room(r, "orders", true); this.reach = new Room(r, "reach"); this.task = new Room(r, "task"); this.task.fit(128); this.version = -1
  }
  rows() { return this.copies.list ? this.copies.list.room.gpu : this.r.nothing }
  drawOf(block) { const { binds } = this.made.shader, set = {}; for (const [n, { value }] of binds) set[n] = value(this.r, this); const { vertex, index } = block
    return V.draw(this.r.gpu, { shader: this.source, cull: this.t.sides === "both" ? "none" : "back", ...(this.t.blend ? { blend: "premultiplied", depth: { write: false, compare: "less-equal" } } : {}), geometry: { vertexBuffers: [vertex.gpu], vertexBufferLayouts: [{ arrayStride: this.store.stride, attributes: this.store.attributes }], indexBuffer: index.gpu, indexFormat: "uint32", indexCount: 3 }, set }) }
  /** Uploads what the eye changed. The orders start at 0 copies, and `cull` counts them. */
  prepare(planes) {
    const c = this.copies, { row } = this.made, where = n => n in row.where ? row.where[n] >> 2 : 0xffffffff
    this.seen.fit(c.n * 4); const fresh = [this.orders.fit(c.orders.byteLength), this.reach.fit(c.reach.byteLength)]; if (fresh[1] || this.version !== c.version) this.reach.write(c.reach); this.version = c.version
    if (c.orders.length) this.orders.write(c.orders)
    const t = new ArrayBuffer(128); new Float32Array(t).set(planes.flat()); new Uint32Array(t, 96).set([c.n, 0, where("at"), where("size"), row.stride >> 2, c.orders.length / 5]); new Float32Array(t)[25] = this.t.moves; this.task.write(t)
    this.cull ??= V.compute(this.r.gpu, this.r.cull); const key = [this.task, c.of, this.reach, this.orders, this.seen].map(b => b.version).join() + (c.list ? c.list.room.version : "")
    if (this.key !== key) { this.key = key; this.cull.set({ task: this.task.gpu, rows: this.rows(), of_: c.of.gpu, reach: this.reach.gpu, orders: this.orders.gpu, seen: this.seen.gpu }) }
  }
  record(target) {
    const { r, copies: c } = this, key = [...[...this.made.shader.lists].map(l => `${r.lists.get(l).room.version} ${r.cellsOf(l).room.version}`), this.seen.version, this.orders.version, c.list?.room.version, target.version].join(), list = []
    for (const [block, b] of this.bundles) if (!c.blocks.has(block) || b.key !== key) { b.bundle.dispose(); b.draw.dispose?.(); this.bundles.delete(block) }
    for (const block of c.blocks) {
      let b = this.bundles.get(block)
      if (!b) { const first = this.store.blocks.indexOf(block) * seats, draw = this.drawOf(block), orders = this.orders.gpu; b = { key, draw, bundle: V.bundle(r.gpu, { target: target.target }, p => { for (let i = 0; i < seats; i++) p.draw(draw, { indirect: { buffer: orders, offset: (first + i) * 20 } }) }) }; this.bundles.set(block, b); r.recorded++ }
      list.push(b.bundle)
    }
    return list
  }
}
const planesOf = m => { const row = i => [m[i], m[4 + i], m[8 + i], m[12 + i]], w = row(3), out = []; for (const [i, s] of [[0, 1], [0, -1], [1, 1], [1, -1]]) out.push(w.map((v, k) => v + s * row(i)[k])); out.push(row(2)); out.push(w.map((v, k) => v - row(2)[k])); return out.map(p => { const l = Math.hypot(p[0], p[1], p[2]) || 1; return p.map(v => v / l) }) }
/** A sun follows its place in steps of a texel, so its shadows do not crawl. */
export function sunClip({ sun, around, reach }, size) {
  const n = v => { const l = Math.hypot(...v); return v.map(x => x / l) }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  const z = n(three(sun)), x = n(cross(Math.abs(z[1]) > .99 ? [0, 0, 1] : [0, 1, 0], z)), y = cross(z, x), c = three(around), step = 2 * reach / size, snap = v => Math.round(v / step) * step, k = 1 / reach, far = reach * 4
  return [x[0] * k, y[0] * k, -z[0] / far, 0, x[1] * k, y[1] * k, -z[1] / far, 0, x[2] * k, y[2] * k, -z[2] / far, 0, -snap(dot(c, x)) * k, -snap(dot(c, y)) * k, dot(c, z) / far + .5, 1]
}

export async function open(gpu, { screen, patience = 60, split = true, cells = true }) {
  gpu = V.wrap(gpu)
  const r = { gpu, screen, patience, split, cells, eyes: new Map(), paints: new Map(), lists: new Map(), count: 0, recorded: 0, painted: [], gone: [], stores: new Map(), made: new Map(), cull: prepareShader(cull),
    later(b) { r.gone.push(b) }, grids: new Map(), cellsOf(list) { if (!r.grids.has(list)) { const c = new Cells(r, r.lists.get(list)); c.room.fit(64); r.grids.set(list, c) } return r.grids.get(list) },
    shapes(corners) { const key = JSON.stringify(corners); if (!r.stores.has(key)) r.stores.set(key, new Shapes(r, corners)); return r.stores.get(key) },
    copies(t, store) { if (!r.made.has(t)) r.made.set(t, new Copies(r, t, store)); return r.made.get(t) } }
  r.soft = V.sampler(gpu, { magFilter: "linear", minFilter: "linear" }); r.compare = V.sampler(gpu, { compare: "less-equal", magFilter: "linear", minFilter: "linear" }); r.nothing = V.storage(gpu, 16)
  return {
    async load({ given: world, sees, show }) {
      for (const h of Object.values(world)) if (h?.is === "rows") r.lists.set(h, new List(r, h.name, h.declared))
      const wr = new Room(r, "world"); wr.fit(Math.max(world.layout.stride, 16)); r.world = wr.gpu; const values = {}, versions = {}
      const eyes = Object.keys(sees).map(n => world[n]), coloured = new Set()
      // From the holes: which images are read as colours, and so which eyes are only maps
      const probe = new Shader(), scan = p => { const s = new Shader(); s.body(p.color({ uv: hole(() => "uv"), pixel: hole(() => "pixel"), size: hole(() => "size"), before: hole(() => "before") })); return s }
      const order = []; const visit = i => { if (i.is === "eye") coloured.add(i); else { const s = scan(i); for (const j of s.images) visit(j); if (!order.includes(i)) order.push(i) } }; visit(show)
      for (const e of eyes) {
        const c = coloured.has(e), size = Array.isArray(e.options.size) ? e.options.size : screen.map(n => Math.round(n * (e.options.size ?? 1)))
        const target = c ? V.target(gpu, { size, format: "rgba16float", depth: "depth32float", msaa: e.options.edges !== "hard", clearColor: [0, 0, 0, 0] }) : V.target(gpu, { size, format: "r8unorm", depth: "depth32float" })
        const moving = c ? null : V.target(gpu, { size, format: "r8unorm", depth: "depth32float" })
        r.eyes.set(e, { moving, uniform: gpu.device.createBuffer({ size: 96, usage: ["uniform", "copy_dst"] }), target, version: 0, size, coloured: c, bytes: new Float32Array(24) })
      }
      for (const e of eyes) r.eyes.get(e).sets = sees[e.name].filter(t => coloured.has(e) || !t.blend).map(t => new Set_(r, t, e, coloured.has(e)))
      // An eye whose things read another eye comes after it
      const sorted = []; const place = e => { if (sorted.includes(e)) return; for (const s of r.eyes.get(e).sets) for (const o of [...s.made.shader.images]) if (o !== e) place(o); sorted.push(e) }; eyes.forEach(place)
      for (const p of order) { const s = new Shader(), size = p.size ? (Array.isArray(p.size) ? p.size : screen.map(n => Math.round(n * p.size))) : screen, body = s.body(p.color({ uv: hole(() => "uv_"), pixel: hole(() => "vec2u(pixel_.xy)"), size: hole(() => constant(size)) }))
        const text = s.finish([{ text: `var<private> uv_: vec2f; var<private> pixel_: vec4f;` }, { text: `fn color_() -> vec4f { ${body} }`, site: "color" }, { text: `@vertex fn vs_main(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0., 1.); }\n@fragment fn fs_main(@builtin(position) at: vec4f) -> @location(0) vec4f { pixel_ = at; uv_ = at.xy / ${constant(size)}; return color_(); }` }])
        const target = V.target(gpu, { size, format: p === show ? "rgba8unorm" : "rgba16float" }); r.paints.set(p, { target, shader: s, text }) }
      for (const [, p] of r.paints) { const set = {}; for (const [n, { value }] of p.shader.binds) set[n] = value(r); p.draw = V.draw(gpu, { shader: prepareShader(p.text), depth: false, vertices: 3, set }) }
      // Everything compiles here. A row, a mesh or a chunk that comes later needs no new pipeline.
      const warm = []; for (const e of sorted) for (const s of r.eyes.get(e).sets) { const b = { vertex: gpu.device.createBuffer({ size: 256, usage: ["vertex", "copy_dst"] }), index: gpu.device.createBuffer({ size: 256, usage: ["index", "copy_dst"] }) }, rows = s.copies.list?.room; rows?.fit(16); for (const l of s.made.shader.lists) r.lists.get(l).room.fit(16); s.seen.fit(16); warm.push(s.drawOf(b).compile(r.eyes.get(e).target).then(() => { b.vertex.destroy(); b.index.destroy() })) }
      for (const [, p] of r.paints) warm.push(p.draw.compile(p.target)); { const c = V.compute(gpu, r.cull); warm.push(c.compile()) } await Promise.all(warm)
      const texts = Object.fromEntries(sorted.flatMap(e => r.eyes.get(e).sets.map((s, i) => [`${e.name} ${i}`, s.made])))
      return { texts, r, out: r.paints.get(show).target, show(data) {
        const flat = {}; for (const [n, d] of Object.entries(world.declared)) { if (typeof d === "string") flat[n] = data[n]; else if (!d.is) for (const k in d) flat[`${n}_${k}`] = data[n][k] }
        let moved = false; for (const n in flat) { const v = String(flat[n]); if (values[n] !== v) { values[n] = v; versions[n] = (versions[n] ?? 0) + 1; moved = true } }
        if (moved) { const b = new ArrayBuffer(up(world.layout.stride, 16)); pack(world.layout, new Float32Array(b), new Uint32Array(b), 0, flat); wr.write(b) }
        for (const [h, l] of r.lists) l.give(data[h.name]); for (const [, c] of r.made) c.update(); for (const [, g] of r.grids) g.update()
        for (const e of eyes) { const s = r.eyes.get(e), look = data[e.name], clip = look.matrix ? Array.from(look.matrix) : sunClip(look, s.size[0]), b = new Float32Array(24); b.set(clip); if (look.matrix) { const m = look.inverse, w = m[3 + 8]; b.set([m[8] / w, m[9] / w, m[10] / w, 1], 16) } else { const d = three(look.sun), l = Math.hypot(...d); b.set(d.map(v => v / l), 20); b[23] = 1 }
          if (b.some((v, i) => v !== s.bytes[i])) { s.bytes = b; s.uniform.write(b); s.planes = planesOf(clip); s.version++; tally.sent += 96 } }
        // Something is painted again when one of the things that it reads has another version
        const jobs = []; r.painted = []
        for (const e of sorted) {
          const s = r.eyes.get(e)
          for (const t of s.sets) { const v = [t.copies.version, t.copies.list?.version, ...[...t.made.shader.lists].map(l => r.lists.get(l).version), ...[...t.made.shader.uses].map(u => versions[u]), ...[...t.made.shader.wants, ...t.made.shader.images].map(o => r.eyes.get(o).painted)].join(); t.quiet = t.now === undefined ? 99 : t.now === v ? t.quiet + 1 : 0; t.now = v }
          const parts = s.moving && r.split ? [[s.target, s.sets.filter(t => t.quiet >= 30), "still"], [s.moving, s.sets.filter(t => t.quiet < 30), "moving"]] : [[s.target, s.sets, "all"], ...(s.moving ? [[s.moving, [], "moving"]] : [])]
          for (const [target, sets, part] of parts) { const v = [s.version, ...sets.map(t => `${s.sets.indexOf(t)}:${t.now}`)].join(); s.last ??= {}; if (s.last[part] === v) continue; s.last[part] = v; s.painted = (s.painted ?? 0) + 1; jobs.push([target, sets, s.planes]); r.painted.push(s.moving && r.split ? `${e.name} (${part}: ${sets.length})` : e.name) }
        }
        for (const [, sets, planes] of jobs) for (const t of sets) t.prepare(planes)
        const passes = jobs.map(([target, sets]) => [target, sets.flatMap(t => t.record({ target, version: 1 }))])
        const f = V.frame(gpu, f => {
          if (jobs.length) f.computePass(p => { for (const [, sets] of jobs) for (const t of sets) if (t.copies.n) p.dispatch(t.cull, Math.ceil(t.copies.n / 64)) })
          for (const [target, bundles] of passes) f.pass(target, p => { if (bundles.length) p.bundles(...bundles) })
          if (jobs.length || moved) for (const p of order) { f.pass(r.paints.get(p).target, r.paints.get(p).draw); r.painted.push(p.name) }
        })
        for (const [, s] of r.stores) s.rest(); if (r.gone.length) { const l = r.gone.splice(0); for (const e of r.eyes.values()) for (const t of e.sets) for (const [b, x] of t.bundles) if (l.includes(b.vertex)) { x.bundle.dispose(); t.bundles.delete(b) } f.done.then(() => l.forEach(b => b.destroy())) }
        return f.done
      } }
    }
  }
}
/** What the browser says about a shader, with the piece of TypeScript that the line was written in. */
export async function check(gpu, made) {
  const m = gpu.gpu.createShaderModule({ code: made.text }), info = await m.getCompilationInfo(), e = info.messages.find(m => m.type === "error"); if (!e) return null
  const l = [...made.shader.lines].reverse().find(l => l.from <= e.lineNum); return { says: e.message.split("\n")[0], from: l?.site ?? "the renderer", line: made.text.split("\n")[e.lineNum - 1].trim() }
}
export const lookOf = p => look(p.sees.camera[0], p.given.camera, true)
