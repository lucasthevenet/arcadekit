// The surface of the lake: wind waves, plus the ripples that `ripples.wgsl` simulates around the fighters.
fn waves(p: vec2f, t: f32) -> vec2f {
  var g = vec2f(0.0);
  var a = 0.0045; var q = p; var f = 1.7;
  for (var i = 0; i < 4; i++) {
    let e = 0.03 / f;
    let d = vec2f(t * 0.22, t * 0.13) * (1.0 + f32(i) * 0.4);
    let h = noise2(q * f + d);
    g += a * vec2f(noise2((q + vec2f(e, 0)) * f + d) - h, noise2((q + vec2f(0, e)) * f + d) - h) / e;
    f *= 2.17; a *= 0.42; q = mat2x2f(0.8, 0.6, -0.6, 0.8) * q;
  }
  return g;
}
const POND = vec4f(-8.0, -5.0, 16.0, 8.0); // the simulated patch of water: x, z, width, depth
fn waterNormal(p: vec3f, t: f32) -> vec3f {
  let uv = (p.xz - POND.xy) / POND.zw;
  var g = waves(p.xz, scene.clock.x) * scene.weather.y / (1.0 + t * 0.06);
  let edge = sat(min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)) * 10.0);
  if (edge > 0.0) {
    let e = 1.0 / vec2f(512.0, 256.0);
    let l = textureSampleLevel(ripples, linear, uv - vec2f(e.x, 0), 0.0).x; let r = textureSampleLevel(ripples, linear, uv + vec2f(e.x, 0), 0.0).x;
    let d = textureSampleLevel(ripples, linear, uv - vec2f(0, e.y), 0.0).x; let u = textureSampleLevel(ripples, linear, uv + vec2f(0, e.y), 0.0).x;
    g += vec2f(r - l, u - d) / (2.0 * POND.zw * e) * edge;
  }
  return normalize(vec3f(-g.x, 1.0, -g.y));
}

/** What the lake looks like at p: `seen` is the ray traced mirror image. */
fn lake(p: vec3f, n: vec3f, rd: vec3f, seen: vec3f, t: f32) -> vec3f {
  let f = 0.02 + 0.98 * pow(1.0 - max(dot(n, -rd), 0.0), 5.0);
  let deep = vec3f(0.010, 0.013, 0.020) + skyLight(vec3f(0, 1, 0)) * 0.018;
  return mix(deep, seen, mix(f, 1.0, 0.28));
}
