// Distance functions for sculpting. Lengths are metres.

fn smin(a: f32, b: f32, k: f32) -> f32 {
  let h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}
fn smax(a: f32, b: f32, k: f32) -> f32 { return -smin(-a, -b, k); }
/** Carve b out of a with a soft lip. */
fn carve(a: f32, b: f32, k: f32) -> f32 { return smax(a, -b, k); }

fn sdSphere(p: vec3f, r: f32) -> f32 { return length(p) - r; }
fn sdEllipsoid(p: vec3f, r: vec3f) -> f32 {
  let k0 = length(p / r);
  let k1 = length(p / (r * r));
  return select(k0 * (k0 - 1.0) / k1, -min(r.x, min(r.y, r.z)), k1 < 1e-5);
}
fn sdBox(p: vec3f, b: vec3f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
}
fn sdBox2(p: vec2f, b: vec2f, r: f32) -> f32 {
  let q = abs(p) - b + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn sdCapsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let pa = p - a; let ba = b - a;
  return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)) - r;
}
/** A capsule whose radius changes from ra to rb. */
fn sdLimb(p: vec3f, a: vec3f, b: vec3f, ra: f32, rb: f32) -> f32 {
  let ba = b - a; let l2 = dot(ba, ba); let rr = ra - rb; let a2 = l2 - rr * rr; let il2 = 1.0 / l2;
  let pa = p - a; let y = dot(pa, ba); let z = y - l2;
  let v = pa * l2 - ba * y; let x2 = dot(v, v); let y2 = y * y * l2; let z2 = z * z * l2;
  let k = sign(rr) * rr * rr * x2;
  if (sign(z) * a2 * z2 > k) { return sqrt(x2 + z2) * il2 - rb; }
  if (sign(y) * a2 * y2 < k) { return sqrt(x2 + y2) * il2 - ra; }
  return (sqrt(x2 * a2 * il2) + y * rr) * il2 - ra;
}
/** Upright cylinder with rounded rims. */
fn sdPuck(p: vec3f, r: f32, h: f32, round: f32) -> f32 {
  let d = vec2f(length(p.xz) - r + round, abs(p.y) - h + round);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))) - round;
}
fn sdRing(p: vec3f, r: f32, thick: f32) -> f32 {
  return length(vec2f(length(p.xz) - r, p.y)) - thick;
}
fn sdPlane(p: vec3f, n: vec3f, h: f32) -> f32 { return dot(p, n) - h; }
/** Distance to a quadratic Bezier curve, and the parameter along it. */
fn sdBezier(pos: vec3f, A: vec3f, B: vec3f, C: vec3f) -> vec2f {
  let a = B - A; let b = A - 2.0 * B + C; let c = a * 2.0; let d = A - pos;
  let kk = 1.0 / max(dot(b, b), 1e-9);
  let kx = kk * dot(a, b); let ky = kk * (2.0 * dot(a, a) + dot(d, b)) / 3.0; let kz = kk * dot(d, a);
  let p = ky - kx * kx; let q = kx * (2.0 * kx * kx - 3.0 * ky) + kz;
  var h = q * q + 4.0 * p * p * p;
  if (h >= 0.0) {
    h = sqrt(h);
    let x = (vec2f(h, -h) - q) / 2.0;
    let uv = sign(x) * pow(abs(x), vec2f(1.0 / 3.0));
    let t = clamp(uv.x + uv.y - kx, 0.0, 1.0);
    return vec2f(length(d + (c + b * t) * t), t);
  }
  let z = sqrt(-p); let v = acos(q / (p * z * 2.0)) / 3.0;
  let m = cos(v); let n = sin(v) * 1.732050808;
  let t = clamp(vec2f(m + m, -n - m) * z - kx, vec2f(0.0), vec2f(1.0));
  let one = d + (c + b * t.x) * t.x; let two = d + (c + b * t.y) * t.y;
  return select(vec2f(length(two), t.y), vec2f(length(one), t.x), dot(one, one) < dot(two, two));
}
/** Thicken a shell of width w around the surface. */
fn onion(d: f32, w: f32) -> f32 { return abs(d) - w; }
