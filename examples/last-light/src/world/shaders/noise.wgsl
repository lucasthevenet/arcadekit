// Numbers without a pattern, the same ones for the same place.
fn hash21(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn hash22(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn hash31(p: vec3f) -> f32 {
  var q = fract(p * .1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}
fn noise2(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let t = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1., 0.)), t.x), mix(hash21(i + vec2f(0., 1.)), hash21(i + 1.), t.x), t.y);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let t = f * f * (3. - 2. * f);
  let e = vec2f(0., 1.);
  return mix(
    mix(mix(hash31(i), hash31(i + e.yxx), t.x), mix(hash31(i + e.xyx), hash31(i + e.yyx), t.x), t.y),
    mix(mix(hash31(i + e.xxy), hash31(i + e.yxy), t.x), mix(hash31(i + e.xyy), hash31(i + e.yyy), t.x), t.y), t.z);
}
fn fbm2(p: vec2f, octaves: i32) -> f32 {
  var q = p; var sum = 0.; var weight = .5;
  for (var i = 0; i < octaves; i++) {
    sum += weight * noise2(q);
    q = vec2f(q.x * 1.62 - q.y * 1.21, q.x * 1.21 + q.y * 1.62) + 7.3;
    weight *= .5;
  }
  return sum;
}
