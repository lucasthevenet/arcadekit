// A block of numbers without a seam, for the clouds: r billows like a cauliflower, g is a finer crumb of the same.
@group(0) @binding(0) var block: texture_storage_3d<rgba8unorm, write>;
const SIDE = 64.;

fn hash(p: vec3f, seed: f32) -> vec3f {
  var q = fract((p + seed * 7.31) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn around(p: vec3f, period: f32) -> vec3f { return p - period * floor(p / period); }
// One at the middle of a ball, none between them.
fn balls(at: vec3f, period: f32, seed: f32) -> f32 {
  let p = at * period; let i = floor(p); let f = p - i;
  var least = 9.;
  for (var k = 0; k < 27; k++) {
    let step = vec3f(f32(k % 3), f32((k / 3) % 3), f32(k / 9)) - 1.;
    let away = step + hash(around(i + step, period), seed) - f;
    least = min(least, dot(away, away));
  }
  return 1. - min(sqrt(least), 1.);
}
fn swell(at: vec3f, period: f32, seed: f32) -> f32 {
  let p = at * period; let i = floor(p); let f = p - i; let t = f * f * f * (f * (f * 6. - 15.) + 10.);
  var sum = 0.;
  for (var k = 0; k < 8; k++) {
    let step = vec3f(f32(k & 1), f32((k >> 1) & 1), f32(k >> 2));
    let share = mix(1. - t, t, step);
    sum += share.x * share.y * share.z * hash(around(i + step, period), seed).x;
  }
  return sum;
}
@compute @workgroup_size(4, 4, 4) fn fill(@builtin(global_invocation_id) id: vec3u) {
  let at = (vec3f(id) + .5) / SIDE;
  let wide = swell(at, 4., 1.) * .5 + swell(at, 8., 2.) * .3 + swell(at, 16., 3.) * .2;
  let round = balls(at, 4., 4.) * .55 + balls(at, 9., 5.) * .3 + balls(at, 18., 6.) * .15;
  let crumb = balls(at, 7., 7.) * .6 + balls(at, 15., 8.) * .4;
  let billow = clamp((wide - .25) * 1.1 + (round - .35) * .75, 0., 1.);
  textureStore(block, id, vec4f(billow, crumb, 0., 1.));
}
