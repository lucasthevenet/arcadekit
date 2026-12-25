// The outlines of Sagi's shells. The sculptor cuts along them and the painter lays gold and cobalt along them, so both
// read them from here. Each is a distance in metres, negative on the shell.

fn sagiFlip(p: vec3f) -> vec3f { return vec3f(abs(p.x), p.yz); }
/** The outline of a pointed petal from its spine, 0, to the cleft between two petals, 1. */
fn sagiPetal(x: f32) -> f32 { return 0.30 * x + 0.70 * x * x * x; }

fn maskRim(p: vec3f) -> f32 {
  let edge = -0.006 + 0.20 * (p.y - 0.10) + 2.2 * sq(max(p.y - 0.12, 0.0)) - 0.5 * max(0.05 - p.y, 0.0);
  return (edge - p.z) * 0.94;
}
fn earInto(p: vec3f) -> vec3f {
  var e = sagiFlip(p) - vec3f(0.037, 0.180, 0.000);
  e = vec3f(rot(0.55) * e.xz, e.y).xzy;
  e = vec3f(rot(-0.24) * e.xy, e.z);
  return vec3f(e.x - 1.0 * e.y * abs(e.y), e.y, e.z + 0.10 * e.y + 1.4 * e.y * abs(e.y));
}
/** The hollow of the ear, seen from inside. */
fn earCup(e: vec3f) -> f32 {
  let cup = vec3f(e.x, e.y, (e.z - 0.0150) / 0.60);
  return sdLimb(cup, vec3f(0, 0.032, 0), vec3f(0, 0.094, -0.004), 0.0225, 0.0034) * 0.64;
}
fn yokeRim(p: vec3f) -> f32 {
  let x = abs(p.x);
  let front = 0.106 + 0.66 * x - 2.0 * x * x;
  let back = 0.066 + 0.98 * x - 3.5 * x * x;
  return (mix(back, front, smoothstep(-0.03, 0.03, p.z)) - p.y) * 0.80;
}
fn collarRim(p: vec3f) -> f32 {
  let open = (1.0 - smoothstep(-0.006, 0.022, abs(p.x) - 0.35 * p.y)) * smoothstep(0.0, 0.02, p.z);
  return (p.y - 0.034 + 0.45 * p.z + 0.030 * open) * 0.85;
}
fn lameLow(p: vec3f, i: f32) -> f32 {
  let dip = 0.014 * exp(-p.x * p.x / 0.0011) * smoothstep(-0.02, 0.02, p.z);
  return -0.044 + 0.046 * i - dip;
}
/** The shoulder guard has three tiers, from the top one down: turn, height of the tips, height of the clefts. */
const petalTiers = array<vec3f, 3>(vec3f(0.5, -0.026, 0.012), vec3f(0.0, -0.058, -0.018), vec3f(0.5, -0.090, -0.050));
/** One tier of a lotus: the petals hang from the top. The second number is 0 on a petal's spine and 1 in a cleft. */
fn lotusRim(p: vec3f, shift: f32, tip: f32, cleft: f32) -> vec2f {
  let s = abs(fract(atan2(p.z, p.x) * 6.0 / TAU + shift) - 0.5) * 2.0;
  return vec2f((tip + (cleft - tip) * sagiPetal(s) - p.y) * 0.74, s);
}
fn bracerRim(p: vec3f) -> f32 {
  let round = abs(atan2(p.x, -p.z)) / 2.45;
  let top = mix(0.022, -0.078, sagiPetal(sat(round)));
  let low = mix(-0.198, -0.150, sat(round));
  return max(max((p.y - top) * 0.85, low - p.y), (round - 1.0) * 0.065);
}
/** The long petal on the outside of the thigh, and where on it a point is: across and up, in metres. */
fn windowAt(p: vec3f) -> vec2f { return vec2f(atan2(p.z - p.x * 0.25, p.x + p.z * 0.25) * 0.062, p.y + 0.236); }
fn windowRim(p: vec3f) -> f32 {
  let q = windowAt(p); let y = q.y / 0.132;
  let wide = 0.055 * (1.0 - pow(abs(y), 2.4)) * (1.0 + 0.10 * y);
  return max((abs(q.x) - wide) * 0.75, abs(q.y) - 0.132);
}
/** The greave is a long leaf that climbs over the knee and runs down the shin, wide enough to meet behind the calf. */
fn greaveRim(p: vec3f) -> f32 {
  let y = (p.y + 0.150) / 0.196;
  let half = 1.78 * pow(max(1.0 - pow(abs(y), 2.5), 0.0), 0.85);
  return max((abs(atan2(p.x, p.z + 0.006)) - half) * 0.036, (abs(y) - 1.0) * 0.196);
}
/** A hanging petal: x across, y along from 0 at the root down to -long. */
fn plumeRim(p: vec2f, wide: f32, long: f32) -> f32 {
  let t = sat(-p.y / long);
  let w = wide * mix(0.74, 1.0, smoothstep(0.0, 0.6, t)) * pow(1.0 - t * t * t * t, 0.75);
  return max(max((abs(p.x) - w) * 0.80, p.y - 0.010), -p.y - long);
}
/** The two layers of a skirt plate. `u` has x across the plate. */
struct SagiPlate { mid: vec3f, wing: vec3f }
fn sagiPlate(u: vec3f, apart: f32, lean: f32) -> SagiPlate {
  let s = vec3f(abs(u.x) - apart, u.y - 0.024, u.z + 0.010);
  return SagiPlate(vec3f(u.x, u.y - 0.024, u.z - 0.002), vec3f(rot(lean) * s.xy, s.z));
}
const FRONT_MID = vec2f(0.052, 0.270); const FRONT_WING = vec2f(0.043, 0.210);
const SIDE_MID = vec2f(0.048, 0.205); const SIDE_WING = vec2f(0.039, 0.165);
