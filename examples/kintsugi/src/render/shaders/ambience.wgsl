#include "overlay.wgsl"
// Weather that is always there: maple leaves at dusk, fireflies at night, rain in the storm. Where each one is follows
// from its number and the time, so nothing has to be simulated or born.
struct How {
  view: vec4f,             // 1 for the mirror image, kind, seconds
  lamps: array<vec4f, 4>,  // xyz, and 1 when there is one
}
@group(0) @binding(4) var<uniform> how: How;
const LEAF = 0u; const FIREFLY = 1u; const RAIN = 2u; const SPLASH = 3u;

struct V {
  @builtin(position) clip: vec4f,
  @location(0) p: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) tint: vec4f,
  @location(3) @interpolate(flat) look: vec4f, // seed, softness of the outline, strength of the image, age 0..1
  @location(4) @interpolate(flat) normal: vec3f,
}
fn pick(i: u32, salt: f32) -> f32 { return hash21(vec2f(f32(i) * 1.37 + 0.5, salt)); }
fn about(axis: vec3f, a: f32, v: vec3f) -> vec3f { let c = cos(a); return v * c + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - c); }

@vertex
fn vs_main(@builtin(vertex_index) vertex: u32, @builtin(instance_index) i: u32) -> V {
  var o: V; o.clip = NOWHERE; let under = how.view.x; let t = how.view.z; let kind = u32(how.view.y); let cam = scene.camera;
  let wind = scene.weather.y; let p = corner(vertex); let eye = eyeFor(under);
  let a = pick(i, 1.0); let b = pick(i, 2.0); let c = pick(i, 3.0); let d = pick(i, 4.0);
  var at = vec3f(0.0); var ax = vec3f(1, 0, 0); var ay = vec3f(0, 1, 0); var half = vec2f(0.0); var tint = vec4f(0.0);
  var blur = 0.04; var age = 0.0;
  switch (kind) {
    case LEAF: {
      // A leaf falls for a while and then lies on the lake, turning, until the water takes it.
      let life = 15.0 + 9.0 * a; let turn = t / life + b; let cycle = floor(turn); age = fract(turn);
      let k = hash22(vec2f(f32(i), cycle)); let since = age * life; let fall = 0.34 + 0.22 * c; let high = 2.0 + 3.2 * d;
      let drop = high - fall * since; let lying = drop < 0.012; let flew = min(since, high / fall);
      let glide = wind * (0.55 + 0.4 * a) * flew + 0.05 * (since - flew);
      at = vec3f(k.x * 13.0 - 7.8 + glide, max(drop, 0.012), k.y * 8.5 - 5.2);
      let sway = select(1.0, 0.0, lying);
      at.x += sin(since * 1.3 + a * 9.0) * 0.28 * sway; at.z += cos(since * 1.1 + b * 9.0) * 0.22 * sway;
      let size = 0.026 + 0.024 * d; half = vec2f(size);
      let axis = normalize(vec3f(a - 0.5, 0.35, c - 0.5)); let spin = since * (1.6 + 2.2 * b) + a * 30.0;
      ax = about(axis, spin, vec3f(1, 0, 0)); ay = about(axis, spin, vec3f(0, 0, 1));
      if (lying) { ax = about(vec3f(0, 1, 0), a * 9.0 + since * 0.12, vec3f(1, 0, 0)); ay = cross(ax, vec3f(0, 1, 0)); }
      tint = vec4f(mix(vec3f(0.55, 0.035, 0.012), vec3f(0.75, 0.20, 0.02), d * d), smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.93, 1.0, age)));
    }
    case FIREFLY: {
      var home = vec3f(a * 9.0 - 4.5, 0.0, b * 5.0 - 4.6); let lamp = how.lamps[i % 4u];
      if (lamp.w > 0.5) { home = vec3f(lamp.x + (a - 0.5) * 3.0, 0.0, lamp.z + (b - 0.5) * 2.4); }
      let q = t * (0.10 + 0.10 * c) + d * 50.0;
      at = home + vec3f(sin(q * 2.1) * 0.6 + sin(q * 5.3) * 0.16, 0.5 + 0.9 * c + 0.32 * sin(q * 3.3 + a * 6.0) + 0.05 * sin(q * 23.0), cos(q * 1.7) * 0.5);
      let beat = fract(t * (0.22 + 0.16 * a) + b); let glow = smoothstep(0.0, 0.10, beat) * (1.0 - smoothstep(0.22, 0.62, beat));
      let seen = normalize(at - eye); ax = normalize(cross(seen, vec3f(0, 1, 0))); ay = cross(ax, seen); half = vec2f(0.055);
      tint = vec4f(vec3f(6.5, 9.0, 1.7) * glow + vec3f(0.05, 0.06, 0.02), 0.0);
    }
    case RAIN: {
      // A box of rain that travels with the camera and repeats.
      let box = vec3f(9.0, 5.2, 9.0); let speed = 8.6 + 2.6 * d; let slant = vec3f(wind * 1.7, -speed, wind * 0.25);
      let middle = cam.eye.xyz + vec3f(cam.forward.x, 0.0, cam.forward.z) * 4.2;
      let start = vec3f(a, b, c) * box + slant * t; let low = vec3f(middle.x - box.x * 0.5, 0.0, middle.z - box.z * 0.5);
      at = low + fract((start - low) / box) * box;
      let along = normalize(slant); let seen = normalize(at - eye); ay = along; ax = normalize(cross(along, seen));
      let away = distance(at, eye); let width = max(0.0011, grain(away) * 0.5);
      half = vec2f(width, 0.085 + 0.075 * d); at.y = max(at.y, half.y * 0.9);
      let behind = skySeen(normalize(vec3f(seen.x, 0.5, seen.z)));
      let near = smoothstep(0.5, 1.6, away);
      tint = vec4f((behind * 1.25 + vec3f(0.05, 0.06, 0.075) + litAt(at) * 0.05 + scene.weather.z * vec3f(2.0, 2.3, 3.0)) * (0.0011 / width) * near, 0.12 * near) * sat(scene.weather.x);
    }
    default: {
      // Where a drop lands it leaves a crown for a moment, then a small ring.
      let beat = t * (1.9 + 1.2 * a) + b; age = fract(beat); let k = hash22(vec2f(f32(i) * 0.73, floor(beat)));
      let middle = cam.eye.xyz + vec3f(cam.forward.x, 0.0, cam.forward.z) * 5.0;
      at = vec3f(middle.x + (k.x - 0.5) * 12.0, 0.004, middle.z + (k.y - 0.5) * 10.0);
      ax = vec3f(1, 0, 0); ay = vec3f(0, 0, 1); half = vec2f(0.015 + 0.085 * sqrt(age));
      let seen = normalize(at - eye);
      tint = vec4f((skySeen(normalize(vec3f(seen.x, 0.35, seen.z))) * 1.1 + vec3f(0.04)) * sq(1.0 - age), 0.0) * sat(scene.weather.x); blur = 0.15;
    }
  }
  let away = distance(at, eye);
  let front = dot(vec3f(at.x, at.y * (1.0 - 2.0 * under), at.z) - cam.eye.xyz, cam.forward.xyz);
  if (front < 0.2 || (under > 0.5 && at.y < 0.03)) { return o; }
  let least = grain(away) * 0.55;
  if (kind == LEAF || kind == FIREFLY) { half = max(half, vec2f(least)); }
  var world = at + ax * half.x * p.x + ay * half.y * p.y;
  if (under > 0.5) { world = reflected(world); }
  o.clip = project(world); o.p = p; o.world = world; o.tint = tint; o.normal = cross(ax, ay);
  // A leaf that passes close to the lens is out of focus.
  o.look = vec4f(a, max(sat(0.9 - away * 0.42), grain(away) / max(half.x, 1e-4)), select(1.0, mirrorShare(at), under > 0.5), age);
  return o;
}

/** How far outside a maple leaf a point is: seven lobes that taper to points, and the stalk. */
fn maple(p: vec2f) -> f32 {
  var d = 9.0; let q = vec2f(abs(p.x), p.y + 0.25);
  for (var k = 0; k < 4; k++) {
    let f = f32(k); let a = f * 0.86; let long = 1.16 - 0.10 * f - 0.09 * f * f;
    let r = vec2f(cos(a) * q.x - sin(a) * q.y, sin(a) * q.x + cos(a) * q.y);
    let h = sat(r.y / long); let wide = 0.30 * long * pow(sin(PI * min(pow(h, 0.62), 1.0)), 0.9) * (1.0 - 0.28 * h);
    d = min(d, max(abs(r.x) - wide, max(-r.y, r.y - long)));
  }
  return min(d, max(abs(q.x) - 0.022, max(q.y, -q.y - 0.62)));
}

@fragment
fn fs_main(v: V) -> @location(0) vec4f {
  let under = how.view.x; let kind = u32(how.view.y);
  let open = uncovered(v.world, select(0.05, 0.16, kind == SPLASH), under);
  if (open <= 0.0) { discard; }
  var c = vec4f(0.0);
  switch (kind) {
    case LEAF: {
      let d = maple(v.p * 1.12); let cover = (1.0 - smoothstep(-v.look.y, v.look.y * 0.7 + 0.01, d)) * v.tint.a;
      let seen = normalize(v.world - eyeFor(under)); let n = select(v.normal, -v.normal, dot(v.normal, seen) > 0.0);
      let vein = 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.05, abs(v.p.x)));
      let through = sat(-dot(n, scene.sun.xyz)); let face = sat(dot(n, scene.sun.xyz));
      let light = skySeen(vec3f(n.x, abs(n.y) + 0.2, n.z)) * 0.8 + scene.sunColor.rgb * (face * 0.30 + through * vec3f(0.62, 0.40, 0.25));
      c = vec4f(v.tint.rgb * light * vein, 1.0) * cover;
    }
    case FIREFLY: {
      let r = length(v.p); c = vec4f(v.tint.rgb * (0.010 / (r * r + 0.007) * (1.0 - smoothstep(0.55, 1.0, r))), 0.0);
    }
    case RAIN: { c = v.tint * (1.0 - v.p.x * v.p.x) * smoothstep(-1.0, 0.4, v.p.y) * (1.0 - smoothstep(0.85, 1.0, v.p.y)); }
    default: {
      let r = length(v.p); let wide = mix(9.0, 16.0, v.look.w);
      c = v.tint * (exp(-sq((r - 0.78) * wide)) + 1.4 * exp(-r * r * 30.0) * (1.0 - smoothstep(0.0, 0.25, v.look.w))) * (1.0 - smoothstep(0.93, 1.0, r));
    }
  }
  if (under > 0.5) { c *= v.look.z * smoothstep(0.2, 0.6, noise2(vec2f(v.world.x * 5.0, v.world.y * 30.0 + scene.clock.x * 2.4))); }
  return max(c, vec4f(0.0)) * open;
}
