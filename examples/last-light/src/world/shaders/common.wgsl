// Shared by every pass that draws the world. Group 0 is the picture, group 1 belongs to the layer that draws, and
// group 2 (sun.wgsl) holds the sun's depth maps, which a pass cannot read while it is drawing one of them.
struct Frame {
  clip: mat4x4f,     // world to clip space, jittered. The sun's own passes put the sun's matrix here
  steady: mat4x4f,   // the same without jitter
  before: mat4x4f,   // steady, one picture ago
  sun_body: mat4x4f, // world to the maps of sun.wgsl
  sun_near: mat4x4f,
  sun_wide: mat4x4f,
  sun_still: mat4x4f,
  eye: vec4f,        // w: seconds
  right: vec4f,      // scaled so that eye + (forward + ndc.x * right + ndc.y * up) * distance is a world position. w: size of a pixel one metre away
  up: vec4f,         // w: seconds since the last picture, or -1 after a cut
  forward: vec4f,    // w: how much of that time the shutter is open
  size: vec4f,       // drawn width and height in pixels, and one over each
  sun: vec4f,        // towards the sun. w: picture number modulo 64
  sun_light: vec4f,  // irradiance on a surface that faces it, how bright the air shines in it
  zenith: vec4f,     // sky radiance straight up. w: how much of the sky trees and walls hide from what lies below
  horizon: vec4f,    // away from the sun. w: haze per metre
  glow: vec4f,       // at the horizon under the sun. w: metres over which haze thins out with height
  ground: vec4f,     // light that comes back from the land below. w: height at which haze is given
  wind: vec4f,       // direction on the ground, speed, gust
  player: vec4f,     // w: speed
  player_way: vec4f, // unit velocity. w: how far across the road the board is
  rival: vec4f,
  rival_way: vec4f,
  down: vec4f,       // the lowest part of the player once he has fallen. w: 0 while he rides, and soon after it 1
  down_land: vec4f,  // how steeply the land climbs away from there, towards x, -x, z and -z
  bars: array<Bar, 32>, // 16 capsules for each rider
  cars: array<Car, 4>
}
struct Bar { start: vec4f, end: vec4f } // start.w: radius, or 0 when unused
struct Car { at: vec4f, way: vec4f }  // at.w: 1 when used. way.w: speed

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> sky_light: array<vec4f, 9>; // spherical harmonics of the sky's irradiance / pi
@group(0) @binding(2) var clamped: sampler;
@group(0) @binding(3) var tiled: sampler;
@group(0) @binding(4) var sky_map: texture_2d<f32>;           // the sky and ground around, blurrier in each mip
@group(0) @binding(5) var materials: texture_2d_array<f32>;   // albedo, a: height
@group(0) @binding(6) var reliefs: texture_2d_array<f32>;     // rg: slope * .5 + .5, b: roughness, a: openness
@group(0) @binding(7) var dither: texture_2d<f32>;            // 64 x 64 blue noise

const PI = 3.14159265;
const ASPHALT = 0; const EARTH = 1; const THATCH = 2; const ROCK = 3; const GRAVEL = 4; const BARK = 5; const LITTER = 6;
const COTTON = 7; const DENIM = 8;

// ---- noise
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
// A different value for every pixel and picture, spread so evenly that TAA averages it away.
fn blue(pixel: vec2f, offset: vec2f) -> f32 {
  let n = textureLoad(dither, vec2i(pixel + offset) & vec2i(63), 0).r;
  return fract(n + frame.sun.w * .61803399);
}
fn luma(c: vec3f) -> f32 { return dot(c, vec3f(.2126, .7152, .0722)); }
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }

// ---- the sky
// Radiance from a direction, without clouds and the disc of the sun. The bake, the haze and the background all ask this.
fn heaven(way: vec3f) -> vec3f {
  let height = max(way.y, 0.);
  let level = normalize(way.xz + vec2f(1e-5, 0.));
  let facing = dot(level, normalize(frame.sun.xz)) * .5 + .5; let sunward = facing * facing;
  // Three layers of air that melt into each other: a warm band on the horizon, a pale middle, and the blue above.
  let band = mix(frame.horizon.rgb * vec3f(1.12, .98, .86), pale(frame.glow.rgb, 1.25) * .95, sunward * sunward);
  let middle = mix(frame.zenith.rgb * 1.9, band, .34);
  let above = frame.zenith.rgb * mix(1.35, .7, height);
  let sky = above + (middle - above) * exp(-height * 5.) + (band - middle) * exp(-height * 14.);
  // Light that dust throws forward: a wide veil that is paler than the sun, and a tight one that is almost white.
  let off = 1. - dot(way, frame.sun.xyz); let near = 1. / (1. + 150. * off);
  return sky + pale(frame.glow.rgb, .6) * .5 * exp(-off * 9.) + pale(frame.glow.rgb, .35) * 3.2 * near * sqrt(near);
}
// The same brightness with less of its colour, or more.
fn pale(c: vec3f, keep: f32) -> vec3f { return mix(vec3f(luma(c)), c, keep); }
fn sky_uv(way: vec3f) -> vec2f {
  // Rows crowd at the horizon, where the picture changes most.
  let height = asin(clamp(way.y, -1., 1.)) / (.5 * PI);
  return vec2f(atan2(way.x, -way.z) / (2. * PI) + .5, .5 - .5 * sign(height) * sqrt(abs(height)));
}
fn sky_way(uv: vec2f) -> vec3f {
  let v = 1. - 2. * uv.y;
  let height = sign(v) * v * v * .5 * PI;
  let turn = (uv.x - .5) * 2. * PI;
  return vec3f(sin(turn) * cos(height), sin(height), -cos(turn) * cos(height));
}
fn reflected(way: vec3f, rough: f32) -> vec3f { return textureSampleLevel(sky_map, clamped, sky_uv(way), rough * 5.5).rgb; }
// Irradiance / pi from everything but the sun, so albedo * ambient(n) is what a rough surface sends out.
fn ambient(n: vec3f) -> vec3f {
  let l = &sky_light;
  return max(vec3f(0.),
    (*l)[0].rgb + (*l)[1].rgb * n.y + (*l)[2].rgb * n.z + (*l)[3].rgb * n.x
    + (*l)[4].rgb * n.x * n.y + (*l)[5].rgb * n.y * n.z + (*l)[6].rgb * (3. * n.z * n.z - 1.)
    + (*l)[7].rgb * n.x * n.z + (*l)[8].rgb * (n.x * n.x - n.y * n.y));
}

// ---- the view of a fallen rider
// How much higher the land is that far from him.
fn climbs(q: vec2f) -> f32 { return dot(frame.down_land, max(vec4f(q.x, -q.x, q.y, -q.y), vec4f(0.))); }
// Whatever grows between the lens and the body must not hide it. `high` is how far up it may reach at a place, as a
// height in the world, `minds` how far that counts there, 0 to 1, and `aside` which way is out of the view.
struct Sight { high: f32, minds: f32, aside: vec2f }
fn sight(at: vec2f) -> Sight {
  if (frame.down.w == 0.) { return Sight(0., 0., vec2f(0.)); }
  let line = frame.eye.xz - frame.down.xz; let long = max(length(line), .5); let way = line / long;
  let q = at - frame.down.xz; let along = dot(q, way) / long; let across = vec2f(-way.y, way.x); let off = dot(q, across);
  // The view narrows from the length of a body to the lens, before which the picture is wide again.
  let wide = mix(1.05, .55, clamp(along, 0., 1.));
  let minds = ramp(wide + .55, wide, abs(off)) * ramp(-1.1 / long, -.5 / long, along) * ramp(1.5, 1.1, along);
  // Up to where his feet may lie it must not hide what is on the land.
  let feet = .8 / long; let low = frame.down.y + climbs(q);
  let high = mix(low, frame.eye.y - .75, clamp((along - feet) / max(1. - feet, .1), 0., 1.));
  return Sight(high, minds * frame.down.w, normalize(way * .8 + across * off / (abs(off) + .4)));
}
// Trees do not give way. Their leaves thin out where they would hang before him. How much of one stays.
fn stays(p: vec3f) -> f32 {
  if (frame.down.w == 0.) { return 1.; }
  let line = frame.down.xyz + vec3f(0., .5, 0.) - frame.eye.xyz; let q = p - frame.eye.xyz;
  let along = dot(q, line) / dot(line, line); let off = distance(q, line * along) / max(along, .05);
  return 1. - frame.down.w * ramp(1.5, .9, off) * ramp(1., .85, along);
}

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
  let sun = frame.sun.xyz; let n = s.normal;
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
  let ray = p - frame.eye.xyz; let distance = length(ray); let way = ray / max(distance, 1e-4);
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

// ---- what every shader returns
// motion.xy is how far the point moved over the picture since the last one, z how much of that the blur may use,
// and w how much of the colour is soft light, which is all that contact shade may darken. Riders alone have a z below .25:
// the player none, and his rival a negative one, whose size counts.
struct Pixel { @location(0) color: vec4f, @location(1) motion: vec4f }
fn moved(now: vec4f, before: vec4f) -> vec2f { return (now.xy / now.w - before.xy / before.w) * vec2f(.5, -.5); }
fn pixel(lit: Lit, p: vec3f, now: vec4f, before: vec4f, blur: f32) -> Pixel {
  let share = clamp(luma(lit.soft) / max(luma(lit.color), 1e-5), 0., 1.);
  return Pixel(vec4f(max(haze(lit.color, p), vec3f(0.)), 1.), vec4f(moved(now, before), blur, share));
}

// ---- helpers for relief
// Turn a normal by a slope read from `reliefs`, given how the texture lies in the world.
fn lean(n: vec3f, along: vec3f, across: vec3f, slope: vec2f) -> vec3f { return normalize(n - along * slope.x - across * slope.y); }
