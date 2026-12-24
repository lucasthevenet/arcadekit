// The lake: a hand's breadth of clear water over stones. Waves are sums of smooth noise, and each octave leaves the sum
// before it gets finer than a pixel. What it would have added comes back as a slight stretch of the mirror image.
const POND = vec4f(-8.0, -5.0, 16.0, 8.0); // the simulated patch of water: x, z, width, depth
const DEPTH = 0.16;

/** Value noise with its slope: height, d/dx, d/dy. */
fn swell(p: vec2f) -> vec3f {
  let i = floor(p); let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  let a = hash21(i); let b = hash21(i + vec2f(1, 0)); let c = hash21(i + vec2f(0, 1)); let d = hash21(i + vec2f(1, 1));
  let k = a - b - c + d;
  return vec3f(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y, du * (vec2f(b - a, c - a) + k * u.yx));
}

/** Slope of the wind waves, and in z how much slope was too fine for `foot`, the length of water under one pixel. */
fn waves(p: vec2f, foot: f32) -> vec3f {
  let wind = scene.weather.y; let t = scene.clock.x;
  // Fixed for a stage: a pace that followed the gusts would shift the whole pattern, further with every minute played.
  let pace = select(0.38, 0.64, scene.stage.x > 1.5);
  // Gusts leave dark, ruffled lanes between stretches of glass.
  let lane = fbm2(p * vec2f(0.10, 0.27) + vec2f(t * 0.05, t * 0.021), 2) * 1.33;
  let rough = wind * mix(smoothstep(0.34, 0.68, lane) * 0.9 + 0.12, 1.0, sat(wind * 1.2 - 0.5));
  var slope = vec2f(0.0); var lost = 0.0;
  var turn = mat2x2f(0.94, 0.34, -0.34, 0.94);
  var size = 0.62; var tall = 0.050;
  for (var i = 0; i < 5; i++) {
    let f = f32(i);
    // Longer along the crest than across it.
    let q = (turn * p) * vec2f(0.62, 1.0) * size;
    let run = vec2f(0.17, 1.0) * t * pace * sqrt(size);
    let keep = 1.0 - smoothstep(0.20, 0.62, foot * size);
    if (keep > 0.0) {
      let h = swell(q - run + f * 17.0);
      slope += (h.yz * vec2f(0.62, 1.0) * turn) * tall * keep;
    }
    lost += sq(tall * (1.0 - keep));
    turn = mat2x2f(0.62, 0.78, -0.78, 0.62) * turn;
    size *= 2.15; tall *= mix(0.72, 0.95, sat(wind));
  }
  let force = rough * (1.15 + 1.5 * sat(wind - 0.45));
  return vec3f(slope * force, sqrt(lost) * force * 0.40);
}

/** Rings of falling rain. Every cell of three grids holds one drop at a time. */
fn rainRings(p: vec2f, foot: f32) -> vec2f {
  var slope = vec2f(0.0);
  for (var i = 0; i < 3; i++) {
    let f = f32(i); let cells = 2.6 + f * 1.7;
    let fine = 1.0 - smoothstep(0.02, 0.09, foot * 0.5);
    if (fine <= 0.0) { break; }
    let q = rot(f * 1.1 + 0.3) * p * cells + f * 5.3; let id = floor(q);
    let clock = scene.clock.x * (1.15 + 0.2 * f) + hash21(id + f * 31.0) * 9.0;
    let life = fract(clock); let h = hash22(id + floor(clock) * 1.7);
    if (h.x + h.y > 2.0 * scene.weather.x) { continue; }
    let away = q - id - 0.5 - (h - 0.5) * 0.34; let r = length(away);
    let ring = (r - life * 0.36) * 24.0;
    let push = -ring * exp(-ring * ring * 0.4) * sq(1.0 - life) * (1.0 - smoothstep(0.32, 0.42, r));
    slope += rot(-(f * 1.1 + 0.3)) * (away / max(r, 1e-3)) * push * 0.62 * fine;
  }
  return slope;
}

fn pondAt(uv: vec2f) -> f32 { return textureSampleLevel(ripples, linear, uv, 0.0).x; }
/** Slope of the simulated ripples, and how strongly the surface curves, which focuses light on the bed. */
fn stir(p: vec2f) -> vec3f {
  let uv = (p - POND.xy) / POND.zw;
  let edge = sat(min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y)) * 10.0);
  if (edge <= 0.0) { return vec3f(0.0); }
  let e = 1.25 / vec2f(512.0, 256.0);
  let l = pondAt(uv - vec2f(e.x, 0)); let r = pondAt(uv + vec2f(e.x, 0)); let d = pondAt(uv - vec2f(0, e.y)); let u = pondAt(uv + vec2f(0, e.y));
  let cell = POND.zw * e;
  return vec3f(vec2f(r - l, u - d) / (2.0 * cell), (l + r + d + u - 4.0 * pondAt(uv)) / cell.x) * edge;
}

fn footprint(p: vec3f, t: f32) -> f32 {
  let pixel = 2.0 * scene.camera.eye.w * scene.size.w;
  return t * pixel / max((scene.camera.eye.y - p.y) / t, 0.02);
}
fn waterNormal(p: vec3f, t: f32) -> vec3f {
  let foot = footprint(p, t);
  let w = waves(p.xz, foot);
  var g = w.xy + clamp(stir(p.xz).xy, vec2f(-0.9), vec2f(0.9));
  if (scene.weather.x > 0.0) { g += rainRings(p.xz, foot); }
  // Averaged over frames this tilt blurs the mirror along the line of sight, as fine waves do.
  let away = normalize(p.xz - scene.camera.eye.xz);
  let dice = interleaved(floor(screenOf(p) * scene.size.xy), scene.clock.z) - 0.5;
  g += away * dice * w.z;
  return normalize(vec3f(-g.x, 1.0, -g.y));
}
fn screenOf(p: vec3f) -> vec2f {
  let cam = scene.camera; let d = p - cam.eye.xyz; let z = max(dot(d, cam.forward.xyz), 1e-3);
  return vec2f(dot(d, cam.right.xyz) / cam.right.w, -dot(d, cam.up.xyz)) / (z * cam.eye.w) * 0.5 + 0.5;
}

/** Rounded stones of mixed sizes: colour, and in alpha the crevices between them. */
fn pebbles(p: vec2f) -> vec4f {
  var near = 9.0; var next = 9.0; var id = vec2f(0.0);
  let base = floor(p); let f = p - base;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let g = vec2f(f32(x), f32(y)); let h = hash22(base + g);
    let d = length(g + 0.15 + h * 0.7 - f) * (0.80 + 0.45 * h.y);
    if (d < near) { next = near; near = d; id = base + g; } else if (d < next) { next = d; }
  } }
  let tint = hash22(id + 9.0);
  let stone = mix(vec3f(0.062, 0.066, 0.072), vec3f(0.150, 0.118, 0.088), tint.x) * (0.30 + 1.1 * tint.y * tint.y + 0.3 * tint.x);
  return vec4f(stone, smoothstep(0.02, 0.34, next - near) * (1.0 - 0.55 * near));
}

/** What the lake looks like at p: `seen` is the ray traced mirror image. */
fn lake(p: vec3f, n: vec3f, rd: vec3f, seen: vec3f, t: f32) -> vec3f {
  let facing = max(dot(n, -rd), 0.0);
  let mirror = mix(0.02 + 0.98 * pow(1.0 - facing, 5.0), 1.0, 0.30);
  let foot = footprint(p, t);
  let sun = scene.sun.xyz;
  let up = skyLight(vec3f(0, 1, 0));

  // Down through the surface to the stones, which fade into the murk with the length of the path.
  let dive = refract(rd, n, 0.75);
  let path = DEPTH / max(-dive.y, 0.25);
  let floorAt = p + dive * path;
  let clear = exp(-path * 3.2) * (1.0 - smoothstep(0.06, 0.30, foot));
  var under = vec3f(0.0);
  let murk = scene.fog.rgb * 0.030 + vec3f(0.0015, 0.0035, 0.0040);
  var light = up * 0.34;
  if (t < 14.0) {
    let lit = shadow(p + vec3f(0, 0.004, 0), sun, 5.0, 0.10, 8);
    let shimmer = sat(1.0 - stir(floorAt.xz).z * 0.22) * (0.55 + 0.9 * smoothstep(0.45, 0.75, noise2(floorAt.xz * 5.0 + n.xz * 16.0 + scene.clock.x * 0.3)));
    light += scene.sunColor.rgb * sat(sun.y) * 0.24 * lit * shimmer;
  }
  // Lamps, sparks and blows light the stones, and glance off every ripple.
  var glint = vec3f(0.0);
  let count = u32(scene.counts.y);
  for (var i = 0u; i < count; i++) {
    let lamp = scene.lights[i]; let to = lamp.at.xyz - p; let d2 = dot(to, to); let r2 = lamp.at.w * lamp.at.w;
    if (d2 > r2) { continue; }
    let l = to / sqrt(d2); let fade = sq(sat(1.0 - sq(d2 / r2))) / (d2 + 0.05);
    light += lamp.color.rgb * fade * sat(l.y) * 0.30;
    if (i >= FILLS) { glint += lamp.color.rgb * fade * glance(n, -rd, l, 0.10); }
  }
  if (clear > 0.004) {
    let stones = pebbles(floorAt.xz * 7.5);
    under = stones.rgb * (0.06 + 0.94 * stones.a) * light * clear;
  }
  under += murk * (0.4 + light * 3.0) * (1.0 - clear * 0.6);

  // The path of light under the sun or the moon. Fine waves spread it far wider than the disc.
  let orbAt = orb(u32(scene.stage.x));
  let spread = 0.05 + 0.07 * scene.weather.y;
  let sparkle = 0.35 + 1.5 * smoothstep(0.52, 0.80, noise2(p.xz * vec2f(3.0, 9.0) + scene.clock.x * vec2f(0.5, 0.9)));
  glint += glow() * glance(n, -rd, orbAt, spread) * sparkle;

  // Deeper in tone towards the viewer, so the fighters stand on something darker than the sky.
  let tone = mix(vec3f(0.70, 0.74, 0.84), vec3f(0.97), smoothstep(2.5, 16.0, t));
  return under * (1.0 - mirror) + seen * tone * mirror + glint;
}
fn glow() -> vec3f {
  switch u32(scene.stage.x) {
    case 0u: { return vec3f(1.3, 0.34, 0.07) * scene.ambient.rgb; }
    case 1u: { return vec3f(0.26, 0.34, 0.52) * scene.ambient.rgb; }
    default: { return vec3f(0.80, 0.42, 0.09) * scene.ambient.rgb; }
  }
}
/** A soft highlight on water whose finest waves have the slope `spread`. */
fn glance(n: vec3f, v: vec3f, l: vec3f, spread: f32) -> f32 {
  let h = normalize(l + v); let nh = max(dot(n, h), 1e-3); let s2 = spread * spread;
  let slope2 = (1.0 - nh * nh) / (nh * nh);
  let f = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return f * exp(-slope2 / s2) / (PI * s2 * 4.0 * nh * nh * nh * nh * max(dot(n, v), 0.08)) * sat(l.y * 8.0) * 0.5;
}
