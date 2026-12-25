// Random numbers and the directions drawn from them, for photo mode.
var<private> seed: vec3u;

/** Three numbers in 0..1. PCG in three dimensions, from "Hash Functions for GPU Rendering", Jarzynski and Olano 2020. */
fn dice() -> vec3f {
  seed = seed * 1664525u + 1013904223u;
  seed.x += seed.y * seed.z; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y;
  seed ^= seed >> vec3u(16u);
  seed.x += seed.y * seed.z; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y;
  return vec3f(seed >> vec3u(8u)) / 16777216.0;
}
/** A point in the unit circle. */
fn disc() -> vec2f {
  let u = dice();
  return sqrt(u.x) * vec2f(cos(TAU * u.y), sin(TAU * u.y));
}
/** A direction above the surface, more often close to its normal. */
fn around(n: vec3f) -> vec3f {
  let d = disc();
  return normalize(basis(n) * vec3f(d, sqrt(max(0.0, 1.0 - dot(d, d)))));
}
/** The normal of one facet of a rough surface among those that face the viewer (Heitz 2018). */
fn facet(n: vec3f, v: vec3f, a: f32) -> vec3f {
  let frame = basis(n);
  let view = v * frame;
  let h = normalize(vec3f(a * view.xy, view.z));
  let flat_ = dot(h.xy, h.xy);
  let t1 = select(vec3f(1.0, 0.0, 0.0), vec3f(-h.y, h.x, 0.0) / sqrt(max(flat_, 1e-9)), flat_ > 1e-7);
  let t2 = cross(h, t1);
  var d = disc();
  let s = 0.5 * (1.0 + h.z);
  d.y = (1.0 - s) * sqrt(max(0.0, 1.0 - d.x * d.x)) + s * d.y;
  let m = d.x * t1 + d.y * t2 + sqrt(max(0.0, 1.0 - dot(d, d))) * h;
  return normalize(frame * normalize(vec3f(a * m.xy, max(1e-6, m.z))));
}
