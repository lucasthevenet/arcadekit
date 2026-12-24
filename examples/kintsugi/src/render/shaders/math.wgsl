const PI = 3.14159265359;
const TAU = 6.28318530718;
const FAR = 1e4;

fn sat(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn sq(x: f32) -> f32 { return x * x; }

fn rot(a: f32) -> mat2x2f {
  let c = cos(a); let s = sin(a);
  return mat2x2f(c, s, -s, c);
}

fn hash11(p: f32) -> f32 {
  var x = fract(p * 0.1031);
  x *= x + 33.33;
  return fract(2.0 * x * x);
}
fn hash21(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn hash22(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn hash31(p: vec3f) -> f32 {
  var q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return fract((q.x + q.y) * q.z);
}
fn hash33(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}

fn noise2(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1, 0)), u.x), mix(hash21(i + vec2f(0, 1)), hash21(i + vec2f(1, 1)), u.x), u.y);
}
fn noise3(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash31(i), hash31(i + vec3f(1, 0, 0)), u.x), mix(hash31(i + vec3f(0, 1, 0)), hash31(i + vec3f(1, 1, 0)), u.x), u.y),
    mix(mix(hash31(i + vec3f(0, 0, 1)), hash31(i + vec3f(1, 0, 1)), u.x), mix(hash31(i + vec3f(0, 1, 1)), hash31(i + vec3f(1, 1, 1)), u.x), u.y),
    u.z
  );
}
fn fbm2(start: vec2f, octaves: i32) -> f32 {
  var p = start; var a = 0.5; var v = 0.0;
  for (var i = 0; i < octaves; i++) {
    v += a * noise2(p);
    p = mat2x2f(1.6, 1.2, -1.2, 1.6) * p + 17.3;
    a *= 0.5;
  }
  return v;
}
fn fbm3(start: vec3f, octaves: i32) -> f32 {
  var p = start; var a = 0.5; var v = 0.0;
  for (var i = 0; i < octaves; i++) {
    v += a * noise3(p);
    p = p * 2.03 + vec3f(11.7, 3.1, 7.9);
    a *= 0.5;
  }
  return v;
}

/** Voronoi in 3D: the distance to the nearest wall between two cells, and the id of this cell. */
fn shards(p: vec3f) -> vec4f {
  let base = floor(p); let f = p - base;
  var near = vec3f(0.0); var best = 9.0; var id = vec3f(0.0);
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec3f(f32(x), f32(y), f32(z));
    let r = g + hash33(base + g) * 0.86 + 0.07 - f;
    let d = dot(r, r);
    if (d < best) { best = d; near = r; id = base + g; }
  } } }
  var wall = 9.0;
  for (var z = -1; z <= 1; z++) { for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = id - base + vec3f(f32(x), f32(y), f32(z));
    let r = g + hash33(base + g) * 0.86 + 0.07 - f;
    let apart = r - near;
    if (dot(apart, apart) > 1e-4) { wall = min(wall, dot(0.5 * (near + r), normalize(apart))); }
  } } }
  return vec4f(wall, hash33(id + 3.7));
}

fn interleaved(pixel: vec2f, frame: f32) -> f32 {
  let p = pixel + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

fn basis(n: vec3f) -> mat3x3f {
  let s = select(-1.0, 1.0, n.z >= 0.0);
  let a = -1.0 / (s + n.z); let b = n.x * n.y * a;
  return mat3x3f(vec3f(1.0 + s * n.x * n.x * a, s * b, -s * n.x), vec3f(b, s + n.y * n.y * a, -n.y), n);
}
