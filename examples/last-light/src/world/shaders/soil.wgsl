// What every land is put together from. The soil of a theme follows, and then the land or the road: the road reads the
// soil too, for its broken edge, so that no seam shows where the two meet.
const STREAKS = 9; const MARKS = 10;

struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) road: vec2f,   // metres along the road and to the right of it
  @location(3) traits: vec4f, // openness, dampness, bare rock, and the sun that far hills leave
  @location(4) now: vec4f,
  @location(5) was: vec4f
}
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec4f, @location(2) road: vec2f,
  @location(3) traits: vec4f) -> Point {
  let w = vec4f(p, 1.);
  return Point(frame.clip * w, p, n.xyz, road, vec4f(traits.xyz, n.w), frame.steady * w, frame.before * w);
}
@vertex fn shade(@location(0) p: vec3f) -> @builtin(position) vec4f { return frame.clip * vec4f(p, 1.); }

// A place on the ground. px and py are the metres to the next pixel, s and u lie along the road and to the right of it.
struct Spot { p: vec3f, n: vec3f, px: vec3f, py: vec3f, s: f32, u: f32, damp: f32, bare: f32 }
struct Soil { albedo: vec3f, normal: vec3f, rough: f32, open: f32, grass: f32 }
struct Look { color: vec4f, relief: vec4f }

fn look(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f) -> Look {
  let c = textureSampleGrad(materials, tiled, uv, layer, dx, dy);
  return Look(vec4f(c.rgb * c.rgb, c.a), textureSampleGrad(reliefs, tiled, uv, layer, dx, dy));
}
// Clouds of numbers need no fine filter along the slope, so one level of the picture is enough.
fn level(dx: vec2f, dy: vec2f) -> f32 { return max(0., 10. + .25 * log2(max(dot(dx, dx) * dot(dy, dy), 1e-24))); }
fn marks(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  return textureSampleLevel(materials, tiled, uv, MARKS, level(dx, dy));
}

// Rock and moss are read on the planes they face. `lift` collects the slopes as a direction in the world.
struct Face { color: vec4f, lift: vec3f, open: f32 }
fn face(q: Spot, layer: i32, size: f32) -> Face {
  var w = pow(abs(q.n), vec3f(5.)); w = max(w / (w.x + w.y + w.z) - .06, vec3f(0.)); w /= w.x + w.y + w.z;
  let at = q.p / size; let dx = q.px / size; let dy = q.py / size;
  var out = Face(vec4f(0.), vec3f(0.), 0.);
  if (w.x > 0.) {
    let l = look(layer, at.zy, dx.zy, dy.zy); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.x;
    out.lift += vec3f(0., s.y, s.x) * w.x; out.open += l.relief.a * w.x;
  }
  if (w.y > 0.) {
    let l = look(layer, at.xz, dx.xz, dy.xz); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.y;
    out.lift += vec3f(s.x, 0., s.y) * w.y; out.open += l.relief.a * w.y;
  }
  if (w.z > 0.) {
    let l = look(layer, at.xy, dx.xy, dy.xy); let s = l.relief.rg * 2. - 1.; out.color += l.color * w.z;
    out.lift += vec3f(s.x, s.y, 0.) * w.z; out.open += l.relief.a * w.z;
  }
  return out;
}
// Bushes on far slopes. Each is a ball that stands on the ground: the ray to the eye is tried against those around.
struct Bush { n: vec3f, cover: f32, shade: f32 }
fn bushes(p: vec3f, n: vec3f, eye: vec3f, cell: f32, share: f32, ragged: f32) -> Bush {
  var out = Bush(n, 0., 0.); var first = 0.; let home = floor(p.xz / cell);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let id = home + vec2f(f32(x), f32(y)); let h = hash22(id + 17.); let k = hash21(id * 1.7 + 5.);
    if (k > share) { continue; }
    let off = p.xz - (id + .2 + .6 * h) * cell; let r = cell * mix(.16, .42, fract(k * 57.31)) * (.5 + .8 * ragged);
    let q = vec3f(off.x, -(n.x * off.x + n.z * off.y) / max(n.y, .3) - r * .35, off.y);
    let b = dot(q, eye); let d = b * b - dot(q, q) + r * r;
    if (d > 0.) {
      let half = sqrt(d); let t = half - b;
      if (t > first) {
        first = t; out.n = normalize(q + eye * t); out.cover = ramp(.1, .5, half / r + (ragged - .5) * .9);
      }
    }
    let sb = dot(q, frame.sun.xyz); let sd = sb * sb - dot(q, q) + r * r;
    if (sd > 0. && sb < 0.) { out.shade = max(out.shade, clamp(sqrt(sd) / r * 1.6, 0., 1.)); }
  } }
  return out;
}
// Stalks stand up and catch the evening light that the ground below them hardly sees.
fn stalks(n: vec3f, grass: f32) -> vec3f { return normalize(n + vec3f(frame.sun.x, .1, frame.sun.z) * grass * .34); }
// Near the rider the picture stays readable, further out it streaks as on film.
fn rushing(p: vec3f) -> f32 { return mix(.3, 1., ramp(1.2, 7., distance(p, frame.player.xyz))); }
