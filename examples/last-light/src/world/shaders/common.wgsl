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
  sun_light: vec4f,  // irradiance on a surface that faces it
  zenith: vec4f,     // sky radiance straight up. w: cloud cover
  horizon: vec4f,    // away from the sun. w: haze per metre
  glow: vec4f,       // at the horizon under the sun. w: metres over which haze thins out with height
  ground: vec4f,     // light that comes back from the land below. w: height at which haze is given
  wind: vec4f,       // direction on the ground, speed, gust
  player: vec4f,     // w: speed
  player_way: vec4f, // unit velocity. w: how far across the road the board is
  rival: vec4f,
  rival_way: vec4f,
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
// Radiance from a direction, without the disc of the sun. The bake, the haze and the background all ask this.
fn heaven(way: vec3f) -> vec3f {
  let height = max(way.y, 0.);
  let level = normalize(way.xz + vec2f(1e-5, 0.));
  let facing = dot(level, normalize(frame.sun.xz)) * .5 + .5; let sunward = facing * facing;
  // Three layers of air that melt into each other: a warm band on the horizon, a pale middle, and the blue above.
  let band = mix(frame.horizon.rgb * vec3f(1.2, .92, .76), pale(frame.glow.rgb, 1.4) * .95, sunward * sunward);
  let middle = mix(frame.zenith.rgb * 1.8, band, .36);
  let above = frame.zenith.rgb * mix(1.35, .7, height);
  let sky = above + (middle - above) * exp(-height * 4.4) + (band - middle) * exp(-height * 11.);
  // Light that dust throws forward: a wide golden veil, and a tight one that is almost white.
  let off = 1. - dot(way, frame.sun.xyz); let near = 1. / (1. + 170. * off);
  return sky + pale(frame.glow.rgb, 1.1) * .45 * exp(-off * 8.) + pale(frame.glow.rgb, .6) * 2.8 * near * sqrt(near);
}
// The same brightness with less of its colour, or more.
fn pale(c: vec3f, keep: f32) -> vec3f { return mix(vec3f(luma(c)), c, keep); }
// Two sheets of cloud. The sun stands lower than both, so they burn where they are thin or face it, and stay grey and
// violet where they are thick.
fn clouds(way: vec3f, sky: vec3f) -> vec3f {
  if (way.y < .004) { return sky; }
  let cover = frame.zenith.w; let sun = normalize(frame.sun.xz);
  let off = 1. - dot(way, frame.sun.xyz); let toward = 1. / (1. + 9. * off);
  let gold = pale(frame.glow.rgb, mix(1.6, .75, toward)) * (.52 + 1.1 * toward + 3. / (1. + 300. * off));
  let shade = mix(frame.zenith.rgb * 1.15, frame.horizon.rgb * vec3f(.62, .58, .56), .5) + pale(frame.glow.rgb, .6) * .22 * toward;

  // High ice, combed into threads by the wind.
  let high = way.xz / (way.y + .09);
  let along = vec2f(dot(high, vec2f(.83, .56)) * .42, dot(high, vec2f(-.56, .83)) * 1.5);
  let comb = along + (fbm2(along * .7 + 5.1, 3) - .5) * vec2f(.7, 1.3);
  let threads = fbm2(comb * vec2f(1.3, 3.1), 5) * .6 + fbm2(comb * .55 + 21., 3) * .55;
  let ice = ramp(.6 - .2 * cover, .98 - .2 * cover, threads) * ramp(.03, .2, way.y);
  let veiled = mix(sky, sky * .55 + gold * .8, ice * .8);

  // Lower banks that lie flat along the horizon. A second look towards the sun finds the edges that it reaches.
  let low = way.xz / (way.y + .06) * .42;
  let bank = low + (fbm2(low * .8 + 40., 3) - .5) * vec2f(.7, -.6);
  let here = fbm2(bank, 5); let beyond = fbm2(bank + sun * .16, 4);
  let edge = .62 - .22 * cover;
  let body = ramp(edge, edge + .1, here) * ramp(.012, .06, way.y); let thick = ramp(edge + .02, edge + .24, here);
  let rim = clamp((here - beyond) * 6. + .45, 0., 1.) * (1. - thick * .7);
  return mix(veiled, shade + gold * rim * rim, body * mix(.5, .95, thick));
}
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

fn gloss(n: vec3f, v: vec3f, l: vec3f, rough: f32, f0: f32) -> f32 {
  let h = normalize(v + l);
  let nl = clamp(dot(n, l), 0., 1.); let nv = clamp(dot(n, v), 1e-3, 1.);
  let nh = clamp(dot(n, h), 0., 1.); let vh = clamp(dot(v, h), 0., 1.);
  let a = max(rough * rough, .002); let a2 = a * a;
  let d = nh * nh * (a2 - 1.) + 1.;
  let spread = min(a2 / (PI * d * d), 4000.);
  let hidden = .5 / max(nl * sqrt(nv * nv * (1. - a2) + a2) + nv * sqrt(nl * nl * (1. - a2) + a2), 1e-4);
  return spread * hidden * (f0 + (1. - f0) * pow(1. - vh, 5.)) * nl;
}
// How much of the surroundings a rough mirror returns (Karis' fit of the split sum).
fn mirror(rough: f32, f0: f32, nv: f32) -> f32 {
  let r = rough * vec4f(-1., -.0275, -.572, .022) + vec4f(1., .0425, 1.04, -.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return f0 * (-1.04 * a + r.z) + (1.04 * a + r.w);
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
  return color * keep + heaven(normalize(vec3f(way.x, max(way.y, .015), way.z))) * (1. - keep);
}

// ---- what every shader returns
// motion.xy is how far the point moved over the picture since the last one, z how much of that the blur may use,
// and w how much of the colour is soft light, which is all that contact shade may darken.
struct Pixel { @location(0) color: vec4f, @location(1) motion: vec4f }
fn moved(now: vec4f, before: vec4f) -> vec2f { return (now.xy / now.w - before.xy / before.w) * vec2f(.5, -.5); }
fn pixel(lit: Lit, p: vec3f, now: vec4f, before: vec4f, blur: f32) -> Pixel {
  let share = clamp(luma(lit.soft) / max(luma(lit.color), 1e-5), 0., 1.);
  return Pixel(vec4f(max(haze(lit.color, p), vec3f(0.)), 1.), vec4f(moved(now, before), blur, share));
}

// ---- helpers for relief
// Turn a normal by a slope read from `reliefs`, given how the texture lies in the world.
fn lean(n: vec3f, along: vec3f, across: vec3f, slope: vec2f) -> vec3f { return normalize(n - along * slope.x - across * slope.y); }
