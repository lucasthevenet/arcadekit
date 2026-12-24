#include "overlay.wgsl"
struct Bolt { at: vec4f, look: vec4f } // xyz, seconds old; then direction, look, strength, seed
struct How { view: vec4f, bolts: array<Bolt, 4> } // 1 for the mirror image
@group(0) @binding(4) var<uniform> how: How;
const ALONG = 40u;
const ROUND = 10u;

struct V {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) uv: vec2f,
  @location(2) @interpolate(flat) look: vec4f,
  @location(3) @interpolate(flat) seconds: f32, // old, or for a slab how far the front has gone past it
  @location(4) @interpolate(flat) share: f32,
  @location(5) still: vec3f, // the point before it was mirrored
  @location(6) out: vec3f,   // away from the middle of a slab
}

/** A sickle that stands upright with its belly forward. u runs from tip to tip, v from the inner edge over the front to the back. */
fn crescent(uv: vec2f, age: f32) -> vec3f {
  let a = (uv.x * 2.0 - 1.0) * 1.42; let grow = smoothstep(0.0, 0.16, age);
  let wide = 0.20 * pow(max(cos(a * 1.09), 0.0), 0.75) + 0.002; let turn = uv.y * TAU;
  let r = 0.60 + 0.02 * sin(age * 21.0) - wide * (0.5 - 0.5 * cos(turn));
  let sweep = a + sin(age * 6.0) * 0.08;
  return vec3f((cos(sweep) * r - 0.40) , sin(sweep) * r * 1.04, sin(turn) * wide * 0.20 + sin(a) * 0.10) * grow;
}
struct Slab { at: vec3f, out: vec3f, old: f32, seed: f32 }
/**
 * Stone that breaks out of the lake where the wave passes, leans after it and sinks again. A slab stays where it came up:
 * its number is its place on the lake. Each of the ten stands in its own row, so the nearer ones are drawn later.
 */
fn slab(row: u32, uv: vec2f, x: f32) -> Slab {
  let gap = 0.125; let first = floor(x / gap); let slot = f32((row * 7u) % 10u);
  let k = first - (first - slot - 10.0 * floor((first - slot) / 10.0));
  let old = x - k * gap; let seed = hash21(vec2f(k * 0.71, 3.7)); let other = hash21(vec2f(k * 1.93, 8.1));
  let rise = smoothstep(-0.02, 0.16, old) * (1.0 - smoothstep(0.45, 1.22, old));
  let tall = (0.34 + 0.44 * seed) * rise; let a = uv.x * TAU + seed * 6.0;
  let side = floor(uv.x * 4.0 + 0.5); let ring = floor(uv.y * 5.0 + 0.5);
  let thick = (0.09 + 0.08 * other) * (0.72 + 0.6 * hash21(vec2f(side % 4.0, k))) * pow(1.0 - uv.y, 0.62) * (0.85 + 0.3 * hash21(vec2f(ring, k + side % 4.0)));
  let out = vec3f(cos(a), 0.25, sin(a) * 0.8); let lean = 0.55 + 0.5 * other;
  var o: Slab;
  o.at = vec3f(-old + uv.y * tall * lean, uv.y * tall - 0.01, (f32(row) / 9.0 - 0.5) * 0.66 + uv.y * tall * (seed - 0.5) * 0.5) + vec3f(out.x, 0.0, out.z) * thick;
  o.out = out; o.old = old; o.seed = seed;
  return o;
}

@vertex
fn vs_main(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> V {
  var o: V; o.clip = NOWHERE; let bolt = how.bolts[instance]; let under = how.view.x;
  let cell = vertex / 6u; let c = corner(vertex % 6u) * 0.5 + 0.5;
  let uv = vec2f((f32(cell % ALONG) + c.x) / f32(ALONG), (f32(cell / ALONG) + c.y) / f32(ROUND));
  let big = 0.85 + 0.15 * bolt.look.z; let turn = vec3f(bolt.look.x, 1.0, 1.0);
  o.uv = uv; o.look = bolt.look; o.seconds = bolt.at.w;
  var still = crescent(uv, bolt.at.w);
  if (bolt.look.y > 0.5) {
    let column = cell % ALONG;
    o.uv = vec2f((f32(column % 4u) + c.x) / 4.0, uv.y);
    let stone = slab(column / 4u, o.uv, bolt.at.x * bolt.look.x);
    still = stone.at; o.out = stone.out * turn; o.look.w = stone.seed; o.seconds = stone.old;
  }
  still = bolt.at.xyz + still * turn * big;
  var world = still;
  if (under > 0.5) { world = reflected(world); }
  o.clip = project(world); o.world = world; o.still = still;
  o.share = select(1.0, mirrorShare(still), under > 0.5);
  return o;
}

@fragment
fn fs_main(v: V, @builtin(front_facing) facingUs: bool) -> @location(0) vec4f {
  let across = cross(dpdx(v.still), dpdy(v.still));
  let open = uncovered(v.world, 0.08, how.view.x);
  // The sickle is a closed shape, so its far side is hidden. Mirrors turn the winding around.
  let flipped = (v.look.x < 0.0) != (how.view.x > 0.5);
  if (open <= 0.0 || (v.look.y < 0.5 && facingUs == flipped)) { discard; }
  let seen = normalize(v.still - eyeFor(how.view.x));
  var n = normalize(across + vec3f(0.0, 0.0, 1e-9)); n = select(n, -n, dot(n, seen) > 0.0);
  let facing = min(abs(dot(n, seen)), 1.0); let bounce = reflect(seen, n);
  let sky = skySeen(normalize(vec3f(bounce.x, abs(bounce.y) + 0.03, bounce.z)));
  var c = vec3f(0.0); var hide = 1.0; let t = v.seconds; let seed = v.look.w * 13.0;
  if (v.look.y < 0.5) {
    let a = v.uv.x * 2.0 - 1.0; let front = 1.0 - abs(v.uv.y * 2.0 - 1.0); // 0 at the outer edge, 1 at the inner one
    let brush = noise2(vec2f(a * 26.0 + seed, front * 7.0 - t * 9.0)); let flow = noise2(vec2f(a * 5.0 - t * 5.0, front * 3.0 + seed));
    // Cobalt waves are painted along both edges, and the light inside shines through where the glaze is thin.
    let waves = smoothstep(0.0, 0.10, abs(fract(a * 5.0 + 0.5 * sin(front * 9.0) + t * 1.2) - 0.5) - 0.34 + front * 0.30);
    let rim = 1.0 - smoothstep(0.02, 0.20 + 0.1 * brush, front); let heel = smoothstep(0.74, 0.98, front + 0.08 * brush);
    let cobalt = sat(max(waves * (1.0 - smoothstep(0.28, 0.6, front)), heel));
    let glaze = mix(vec3f(0.86, 0.90, 0.96), vec3f(0.012, 0.055, 0.42), cobalt);
    c = glaze * (skySeen(vec3f(n.x, abs(n.y) + 0.2, n.z)) * 0.8 + 0.5) + sky * (0.06 + 0.94 * pow(1.0 - facing, 5.0));
    c += mix(vec3f(1.5, 2.3, 4.0), vec3f(0.10, 0.45, 3.4), cobalt) * (0.7 + 1.5 * flow);
    c += vec3f(9.0, 13.0, 20.0) * rim * (0.55 + 0.9 * brush); // the cutting edge
    let ends = 1.0 - smoothstep(0.62, 1.0, abs(a) + 0.35 * brush); hide = ends; c *= ends;
  } else {
    if (dot(n, v.out) < 0.0) { discard; }
    let old = v.seconds; let cells = shards(v.still * vec3f(9.0, 7.0, 9.0) + vec3f(seed));
    let foam = noise2(v.still.xy * vec2f(26.0, 17.0) + vec2f(seed, -old * 14.0)) * 0.6 + noise2(v.still.xy * 58.0 - old * 9.0) * 0.4;
    let grit = noise2(v.still.xy * 90.0 + v.still.z * 70.0);
    // Wet basalt: nearly black, with the sky on its edges.
    c = vec3f(0.024, 0.021, 0.022) * (0.4 + 1.1 * grit) * (skySeen(vec3f(n.x, abs(n.y) + 0.3, n.z)) * 1.6 + scene.sunColor.rgb * 0.5 * sat(dot(n, scene.sun.xyz)) + litAt(v.still) * 0.10);
    c += sky * (0.05 + 0.75 * pow(1.0 - facing, 4.0)) * (0.5 + 0.5 * grit);
    let heat = 1.0 - smoothstep(0.05, 0.75, old);
    c += vec3f(16.0, 4.2, 0.45) * (1.0 - smoothstep(0.004, 0.030, cells.x)) * heat * (0.3 + foam) * (1.1 - v.uv.y);
    let white = smoothstep(0.50, 0.70, foam * 0.75 + 0.40 * (1.0 - smoothstep(0.0, 0.11, v.still.y)));
    let day = skySeen(vec3f(0.0, 1.0, 0.0)) * 0.7 + skySeen(normalize(vec3f(scene.sun.x, 0.25, scene.sun.z))) * 0.35 + litAt(v.still) * 0.05;
    c = mix(c, day * 1.1 + 0.03, white * 0.85);
    hide = smoothstep(0.0, 0.02, v.still.y);
    c *= hide;
  }
  var o = vec4f(c, hide) * v.share;
  if (how.view.x > 0.5) { o *= smoothstep(0.2, 0.6, noise2(vec2f(v.world.x * 5.0, v.world.y * 30.0 + scene.clock.x * 2.4))); }
  return max(o, vec4f(0.0)) * open;
}
