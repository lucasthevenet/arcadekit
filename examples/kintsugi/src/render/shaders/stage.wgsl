// The torii in the lake. It is far larger than a brick, so rays march its distance function directly.
const TORII = vec3f(0.0, 0.0, -9.0);

fn stageMap(world: vec3f) -> vec2f {
  let p = world - TORII;
  let q = vec3f(abs(p.x), p.y, p.z);
  let bow = 0.018 * p.x * p.x;
  let post = sdLimb(q, vec3f(2.35, -0.3, 0.0), vec3f(2.05, 4.6, 0.0), 0.24, 0.19);
  let tie = sdBox(p - vec3f(0, 3.65, 0), vec3f(2.75, 0.17, 0.10), 0.02);
  let strut = sdBox(p - vec3f(0, 4.2, 0), vec3f(0.14, 0.42, 0.09), 0.02);
  let beam = sdBox(p - vec3f(0, 4.72 + bow, 0), vec3f(3.05, 0.14, 0.17), 0.02);
  let cap = sdBox(p - vec3f(0, 4.98 + bow * 1.5, 0), vec3f(3.35, 0.13, 0.27), 0.03);
  let red = min(min(post, tie), min(strut, beam));
  return select(vec2f(red, 0.0), vec2f(cap, 1.0), cap < red);
}
fn traceStage(ro: vec3f, rd: vec3f, near: f32, far: f32) -> f32 {
  let span = slab(ro - TORII - vec3f(0, 2.6, 0), reciprocal(rd), vec3f(3.6, 3.0, 0.5));
  var t = max(span.x, near); let end = min(span.y, far);
  if (t >= end) { return FAR; }
  for (var i = 0; i < 64; i++) {
    let h = stageMap(ro + rd * t).x;
    if (h < 0.0004 * t) { return t; }
    t += h;
    if (t > end) { break; }
  }
  return FAR;
}
fn stageNormal(p: vec3f) -> vec3f {
  let k = vec2f(1.0, -1.0); let e = 0.003;
  return normalize(k.xyy * stageMap(p + k.xyy * e).x + k.yyx * stageMap(p + k.yyx * e).x +
    k.yxy * stageMap(p + k.yxy * e).x + k.xxx * stageMap(p + k.xxx * e).x);
}
fn stageMaterial(p: vec3f, n: vec3f) -> Material {
  let kind = stageMap(p).y;
  let grain = fbm3(p * vec3f(9.0, 1.2, 9.0), 4);
  return Material(mix(vec3f(0.44, 0.052, 0.02) * (0.55 + 0.9 * grain), vec3f(0.02), kind), 0.55, 0.0, 0.25, 0.0, vec3f(0.0));
}
