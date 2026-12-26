// Shared by everything that draws the world. Follows heaven.wgsl and noise.wgsl. given.ts says what the names with a dot are.
const ASPHALT = 0; const EARTH = 1; const THATCH = 2; const ROCK = 3; const GRAVEL = 4; const BARK = 5; const LITTER = 6;
const COTTON = 7; const DENIM = 8; const STREAKS = 9; const MARKS = 10; const WAVES = 11;

// Where on the picture this pixel is, in pixels. Every surface says so before it does anything else.
var<private> at_pixel: vec2f;

// A different value for every pixel and picture, spread so evenly that TAA averages it away.
fn blue(pixel: vec2f, offset: vec2f) -> f32 {
  let at = vec2u(vec2i(floor(pixel + offset)) & vec2i(63)); let k = at.y * 64u + at.x;
  let n = unpack4x8unorm(tables.dither.read.four(k >> 2u))[k & 3u];
  return fract(n + frame.count * .61803399);
}
// ---- the sky
// The sky and the ground around, blurrier the rougher the mirror. The copies lie below each other in one picture.
fn copy_of_sky(uv: vec2f, level: f32) -> vec3f {
  let wide = exp2(-level); let top = 1. - wide; let half = vec2f(.5 / (512. * wide), .5 / (256. * wide));
  let p = clamp(uv, half, 1. - half);
  return paints.reflections(vec2f(p.x * wide, top + p.y * wide * .5)).rgb;
}
fn reflected(way: vec3f, rough: f32) -> vec3f {
  let uv = sky_uv(way); let level = rough * 5.5; let low = floor(level);
  return mix(copy_of_sky(uv, low), copy_of_sky(uv, low + 1.), level - low);
}
// Irradiance / pi from everything but the sun, so albedo * ambient(n) is what a rough surface sends out.
fn ambient(n: vec3f) -> vec3f {
  return max(vec3f(0.),
    skylight.l0.rgb + skylight.l1.rgb * n.y + skylight.l2.rgb * n.z + skylight.l3.rgb * n.x
    + skylight.l4.rgb * n.x * n.y + skylight.l5.rgb * n.y * n.z + skylight.l6.rgb * (3. * n.z * n.z - 1.)
    + skylight.l7.rgb * n.x * n.z + skylight.l8.rgb * (n.x * n.x - n.y * n.y));
}

// The size of a pixel one metre away.
fn dot_wide() -> f32 { return 2. * frame.spread.x / view.size.x; }

// ---- light on a surface
struct Surface {
  albedo: vec3f,
  normal: vec3f,
  rough: f32,
  f0: f32,
  open: f32,     // share of the sky this point sees
  through: vec3f // light that comes through from behind, as a colour
}
struct Lit { color: vec3f, soft: vec3f } // soft is the part of the colour that the sun did not send

fn surface(albedo: vec3f, normal: vec3f, rough: f32) -> Surface { return Surface(albedo, normal, rough, .04, 1., vec3f(0.)); }

// Seen flat along it, every solid surface becomes a mirror. What reflects less than two percent is full of holes.
fn glancing(f0: f32) -> f32 { return min(f0 * 50., 1.); }
fn gloss(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nl = clamp(dot(n, l), 0., 1.); let nv = clamp(dot(n, v), 1e-3, 1.);
  let nh = clamp(dot(n, h), 0., 1.); let vh = clamp(dot(v, h), 0., 1.);
  let a = max(rough * rough, .002); let a2 = a * a;
  let d = nh * nh * (a2 - 1.) + 1.;
  let spread = min(a2 / (PI * d * d), 4000.);
  let hidden = .5 / max(nl * sqrt(nv * nv * (1. - a2) + a2) + nv * sqrt(nl * nl * (1. - a2) + a2), 1e-4);
  return spread * hidden * (f0 + (glancing(f0) - f0) * pow(1. - vh, 5.)) * nl;
}
// How much of the surroundings a rough mirror returns (Karis' fit of the split sum).
fn mirror(rough: f32, f0: f32, nv: f32) -> f32 {
  let r = rough * vec4f(-1., -.0275, -.572, .022) + vec4f(1., .0425, 1.04, -.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return f0 * (-1.04 * a + r.z) + glancing(f0) * (1.04 * a + r.w);
}
// `seen` is how much of the sun reaches the point, `eye` is the unit vector to the camera.
fn light(s: Surface, seen: f32, eye: vec3f) -> Lit {
  let sun = frame.sun; let n = s.normal;
  let nl = dot(n, sun);
  let back = clamp(-nl, 0., 1.) * .85 + .35 * pow(clamp(dot(-eye, sun), 0., 1.), 6.);
  var color = frame.sun_light.rgb * seen * (s.albedo / PI * max(nl, 0.) + s.through / PI * back + gloss(n, eye, sun, s.rough, s.f0));
  let nv = clamp(dot(n, eye), 0., 1.);
  let soft = (s.albedo + s.through * .5) * ambient(n) * s.open
    + reflected(reflect(-eye, n), s.rough) * mirror(s.rough, s.f0, nv) * s.open;
  color += soft;
  return Lit(color, soft);
}

// ---- haze
fn haze(color: vec3f, p: vec3f) -> vec3f {
  let ray = p - frame.eye; let distance = length(ray); let way = ray / max(distance, 1e-4);
  // Haze thins with height. This is its integral along the ray.
  let fall = 1. / frame.glow.w;
  let start = exp(-(frame.eye.y - frame.ground.w) * fall);
  let climb = way.y * distance * fall;
  let depth = frame.horizon.w * start * distance * select((1. - exp(-climb)) / climb, 1., abs(climb) < 1e-3);
  let keep = exp(-depth * vec3f(.72, .96, 1.32));
  // Air that lies in the shade of trees and walls has little light of its own to give.
  let own = heaven(normalize(vec3f(way.x, max(way.y, .015), way.z))) * (1. - .82 * frame.zenith.w);
  return color * keep + own * (1. - keep);
}

// ---- what every surface returns
// An eye keeps three numbers for a pixel. The finishing passes need two more: how much of the light is soft, which is
// all that shade in a corner may darken, and whose pixel it is. The first hides in the last bits of the three numbers
// and the second in their signs, so nothing may be blended over them.
const LAND = 0u; const PLAYER = 1u; const RIVAL = 2u; const THING = 4u;
fn pixel(lit: Lit, p: vec3f, whose: u32) -> vec3f {
  let share = u32(round(clamp(luma(lit.soft) / max(luma(lit.color), 1e-5), 0., 1.) * 63.));
  let c = clamp(haze(lit.color, p), vec3f(1e-4), vec3f(6e4));
  let a = (pack2x16float(c.rg) & 0xfffcfffcu) | (share & 3u) | (((share >> 2u) & 3u) << 16u)
    | ((whose & 1u) << 15u) | ((whose & 2u) << 30u);
  let b = (pack2x16float(vec2f(c.b, 0.)) & 0xfffcu) | (share >> 4u) | ((whose & 4u) << 13u);
  return vec3f(unpack2x16float(a), unpack2x16float(b).x);
}
struct Seen { color: vec3f, share: f32, whose: u32 }
fn seen_in(c: vec4f) -> Seen {
  let a = pack2x16float(c.rg); let b = pack2x16float(vec2f(c.b, 0.));
  return Seen(abs(c.rgb), f32((a & 3u) | (((a >> 16u) & 3u) << 2u) | ((b & 3u) << 4u)) / 63.,
    ((a >> 15u) & 1u) | ((a >> 30u) & 2u) | ((b >> 13u) & 4u));
}

// ---- helpers for relief
// Turn a normal by a slope read from `reliefs`, given how the texture lies in the world.
fn lean(n: vec3f, along: vec3f, across: vec3f, slope: vec2f) -> vec3f { return normalize(n - along * slope.x - across * slope.y); }
