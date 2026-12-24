#include "overlay.wgsl"
#include "spark.wgsl"
struct How { window: vec4u, view: vec4f } // first slot; then 1 for the mirror image
@group(0) @binding(4) var<uniform> how: How;
@group(0) @binding(5) var<storage, read> sparks: array<Spark>;

struct V {
  @builtin(position) clip: vec4f,
  @location(0) p: vec2f,
  @location(1) world: vec3f,
  @location(2) @interpolate(flat) tint: vec4f,  // light, and how much it hides what is behind
  @location(3) @interpolate(flat) look: vec4f,  // kind, age 0..1, seed, tone
  @location(4) @interpolate(flat) shape: vec4f, // length over width, softness in metres, seconds old, strength of the image
  @location(5) @interpolate(flat) right: vec3f,
  @location(6) @interpolate(flat) up: vec3f,
}

/** Gold that cools: white, yellow, orange, a last deep red. */
fn cooling(age: f32, tone: f32) -> vec3f {
  let warm = mix(mix(vec3f(26.0, 14.0, 4.4), vec3f(17.0, 5.6, 0.85), smoothstep(0.0, 0.16, age)), vec3f(3.4, 0.48, 0.03), smoothstep(0.2, 0.9, age));
  let cold = mix(vec3f(11.0, 15.0, 22.0), vec3f(0.9, 2.0, 5.0), smoothstep(0.05, 0.8, age));
  let hot = mix(vec3f(22.0, 7.0, 1.6), vec3f(3.4, 0.25, 0.03), smoothstep(0.05, 0.8, age));
  return select(select(warm, cold, tone > 0.5), hot, tone > 1.5) * (1.0 - smoothstep(0.75, 1.0, age));
}
fn about(axis: vec3f, a: f32, v: vec3f) -> vec3f { let c = cos(a); return v * c + cross(axis, v) * sin(a) + axis * dot(axis, v) * (1.0 - c); }

@vertex
fn vs_main(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> V {
  var o: V; o.clip = NOWHERE;
  let s = sparks[(how.window.x + instance) % CAPACITY]; let under = how.view.x;
  let kind = u32(s.look.x); let age = s.at.w / max(s.go.w, 1e-3);
  let at = s.at.xyz; let eye = eyeFor(under); let away = distance(at, eye);
  let front = dot(vec3f(at.x, select(at.y, -at.y, under > 0.5), at.z) - scene.camera.eye.xyz, scene.camera.forward.xyz);
  if (s.at.w >= s.go.w || front < 0.12 || (under > 0.5 && (at.y < 0.01 || kind == RING))) { return o; }
  let seen = (at - eye) / away; let px = grain(away);
  let v = s.go.xyz; let speed = length(v); let seed = s.look.z; let tone = s.look.w;
  let p = corner(vertex);
  let flat = normalize(cross(seen, vec3f(0.0, 1.0, 0.0))); let above = cross(flat, seen);
  var size = s.look.y; var ax = flat; var ay = above; var half = vec2f(size); var tint = vec4f(0.0); var soft = 0.03;
  var base = at;
  switch (kind) {
    case SPARK, MOLTEN, DROPLET, INK, DUST, EMBER: {
      // A grain is as long as the way it flies while the shutter is open.
      var shutter = 0.010;
      if (kind == SPARK) { shutter = 0.026; } else if (kind == DUST) { shutter = 0.014; } else if (kind == MOLTEN) { shutter = 0.012; }
      let side = cross(v / max(speed, 1e-4), seen); let turned = length(side);
      if (turned > 0.02 && speed > 0.02) { ay = side / turned; ax = cross(seen, ay); }
      let width = max(size, px * 0.5); let stretch = speed * shutter * turned;
      half = vec2f(width + stretch * 0.5, width);
      // The head stays where the grain is and the tail trails behind.
      base = at + ax * (dot(ax, v) / max(abs(dot(ax, v)), 1e-5)) * -stretch * 0.5;
      let dim = min(1.0, sq(size / width)) * mix(1.0, 0.55, sat(stretch / (width * 40.0)));
      let twinkle = 0.55 + 0.9 * hash21(vec2f(seed * 311.0, floor(s.at.w * 38.0)));
      if (kind == SPARK) { tint = vec4f(cooling(age, tone) * dim * twinkle * 1.5, 0.0); }
      if (kind == MOLTEN) { tint = vec4f(cooling(0.16 + age * 0.62, max(tone, 2.0 * step(0.7, seed))) * 0.5, 0.95); }
      if (kind == EMBER) { tint = vec4f(cooling(0.2 + age * 0.7, tone) * 0.8 * dim * twinkle * smoothstep(0.0, 0.08, age), 0.0); }
      if (kind == DUST) { tint = vec4f(vec3f(15.0, 7.6, 2.0) * dim * (0.25 + 2.2 * pow(sat(sin(s.at.w * 23.0 + seed * 40.0)), 6.0) + 0.5 * age) * smoothstep(0.0, 0.1, age), 0.0); }
      if (kind == INK) { tint = vec4f(mix(vec3f(0.010, 0.009, 0.012), vec3f(0.010, 0.045, 0.21), tone) , 1.0) * (1.0 - smoothstep(0.55, 1.0, age)); }
      if (kind == DROPLET) {
        // A drop shows the sky behind it upside down, and a point of the sun.
        let through = skySeen(normalize(vec3f(seen.x + (seed - 0.5) * 0.7, 0.12 + 0.55 * fract(seed * 7.0), seen.z)));
        let sun = scene.sunColor.rgb * (0.05 + 0.9 * pow(fract(seed * 13.0), 9.0)) * pow(sat(0.5 + 0.5 * dot(seen, scene.sun.xyz)), 2.0);
        tint = vec4f((through * 0.85 + sun + litAt(at) * 0.035) * dim, 0.45 * dim) * (1.0 - smoothstep(0.8, 1.0, age));
      }
    }
    case SHARD: {
      let turn = seed * 40.0 + s.pull.w * (s.at.w - 0.5 * s.at.w * s.at.w / max(s.go.w, 0.1));
      ax = about(s.pull.xyz, turn, vec3f(1.0, 0.0, 0.0)); ay = about(s.pull.xyz, turn, vec3f(0.0, 1.0, 0.0));
      half = vec2f(max(size, px * 0.6)) * vec2f(0.75 + 0.5 * fract(seed * 17.0), 0.75 + 0.5 * fract(seed * 29.0));
      tint = vec4f(litAt(at) * 0.12, 1.0 - smoothstep(0.92, 1.0, age)); soft = 0.02;
    }
    case MIST: {
      half = vec2f(size * (0.35 + 1.5 * sqrt(age))); soft = 0.35;
      let glow = skySeen(vec3f(0.0, 1.0, 0.0)) * 0.6 + skySeen(normalize(vec3f(scene.sun.x, 0.22, scene.sun.z))) * 0.34;
      let thin = smoothstep(0.0, 0.07, age) * sq(1.0 - age);
      tint = vec4f((glow + min(litAt(at) * 0.05, vec3f(1.6))) * thin, thin * 0.75);
    }
    case RING: {
      ax = vec3f(1.0, 0.0, 0.0); ay = vec3f(0.0, 0.0, 1.0); half = vec2f(size * (0.5 + 3.6 * sqrt(age))); soft = 0.12;
      var glint = skySeen(normalize(reflect(seen, vec3f(0.0, 1.0, 0.0)) + vec3f(0.0, 0.22, 0.0))) * 0.9 + vec3f(0.05);
      if (tone > 1.5) { glint += vec3f(9.0, 2.6, 0.4) * sq(sq(1.0 - age)); }
      if (tone > 0.5 && tone < 1.5) { glint = vec3f(0.0); }
      tint = vec4f(glint, 0.6) * sq(1.0 - age);
    }
    case FLARE: {
      let push = normalize(v + flat * 1e-4); let side = cross(push, seen);
      if (length(side) > 0.1) { ay = normalize(side); ax = cross(seen, ay); }
      half = vec2f(size) * (0.62 + 0.5 * sqrt(age)); soft = 0.7;
      let flash = pow(1.0 - age, 1.6);
      tint = vec4f(select(select(vec3f(34.0, 19.0, 7.0), vec3f(10.0, 15.0, 24.0), tone > 0.5), vec3f(34.0, 7.0, 1.2), tone > 1.5) * flash, 0.0);
    }
    case HALO: {
      half = vec2f(size * (0.12 + 0.95 * (1.0 - pow(1.0 - age, 3.0)))); soft = 0.5;
      tint = vec4f(select(select(vec3f(17.0, 7.4, 1.5), vec3f(6.0, 10.5, 20.0), tone > 0.5), vec3f(26.0, 5.0, 0.8), tone > 1.5) * sq(1.0 - age), 0.0);
    }
    default: {}
  }
  var world = base + ax * half.x * p.x + ay * half.y * p.y;
  if (under > 0.5) { world = reflected(world); }
  o.clip = project(world); o.p = p; o.world = world; o.tint = tint;
  o.look = vec4f(s.look.x, age, seed, tone);
  o.shape = vec4f(half.x / half.y, soft, s.at.w, select(1.0, mirrorShare(at), under > 0.5));
  o.right = ax; o.up = ay;
  return o;
}

/** A splinter of the wall: glaze outside, raw clay inside, and for a moment the gold still runs along its edge. */
fn shard(v: V, fine: f32) -> vec4f {
  let seed = v.look.z; var edge = -9.0;
  for (var i = 0; i < 5; i++) {
    let f = f32(i); let a = TAU * (f + 0.7 * hash21(vec2f(seed * 91.0, f))) / 5.0;
    edge = max(edge, dot(v.p, vec2f(cos(a), sin(a))) - (0.32 + 0.55 * hash21(vec2f(f, seed * 57.0))));
  }
  let cut = 1.0 - smoothstep(-fine, 0.0, edge);
  if (cut <= 0.0) { discard; }
  let seen = normalize(v.world * vec3f(1.0, select(1.0, -1.0, v.world.y < -0.003), 1.0) - eyeFor(step(v.world.y, -0.003)));
  var n = normalize(cross(v.right, v.up) + v.right * v.p.x * 0.5 + v.up * v.p.y * 0.3);
  let outer = dot(cross(v.right, v.up), seen) < 0.0; n = select(-n, n, dot(n, seen) < 0.0);
  let dark = v.look.w > 0.5;
  let line = 1.0 - smoothstep(0.05, 0.12, abs(v.p.y + 0.35 * sin(v.p.x * 2.6 + seed * 9.0) - 0.3 + 0.6 * seed) * v.shape.x);
  var glaze = mix(vec3f(0.82, 0.80, 0.76), vec3f(0.015, 0.05, 0.30), line * step(0.35, fract(seed * 5.0)));
  if (dark) { glaze = mix(vec3f(0.018, 0.016, 0.017), vec3f(0.42, 0.018, 0.012), step(0.55, fract(seed * 5.0))); }
  let albedo = select(select(vec3f(0.52, 0.42, 0.32), vec3f(0.10, 0.07, 0.055), dark), glaze, outer);
  let sun = sat(dot(n, scene.sun.xyz)); let bounce = reflect(seen, n);
  let sky = skySeen(vec3f(n.x, abs(n.y) + 0.15, n.z));
  var c = albedo * (sky * 0.75 + scene.sunColor.rgb * (sun * 0.32 + 0.05) + v.tint.rgb);
  let shine = select(0.05, 0.09 + 0.91 * pow(1.0 - min(abs(dot(n, seen)), 1.0), 5.0), outer);
  c += (skySeen(normalize(vec3f(bounce.x, abs(bounce.y), bounce.z))) + scene.sunColor.rgb * 9.0 * pow(sat(dot(bounce, scene.sun.xyz)), 90.0) + v.tint.rgb * 0.7) * shine;
  c += vec3f(9.0, 2.6, 0.3) * smoothstep(-0.11, -0.01, edge) * (1.0 - smoothstep(0.06, 0.45, v.shape.z));
  return vec4f(c, 1.0) * v.tint.a * cut;
}

/** Light torn into rays, longest along the blow, around a core with a horizontal streak like an old lens makes. */
fn flare(v: V) -> vec3f {
  let r = length(v.p); let seed = v.look.z * 60.0;
  let q = v.p * vec2f(0.72, 1.35); let a = atan2(q.y, q.x) / TAU; let reach = length(q);
  let teeth = max(hash21(vec2f(floor(a * 34.0 + seed), seed)) * (1.0 - abs(fract(a * 34.0 + seed) * 2.0 - 1.0)),
    hash21(vec2f(floor(a * 13.0 - seed), 3.0)) * (1.0 - abs(fract(a * 13.0 - seed) * 2.0 - 1.0)));
  let rays = smoothstep(0.0, 0.25, teeth - reach * 0.95) * (1.0 - smoothstep(0.2, 1.0, reach));
  let core = 0.018 / (r * r + 0.012) * (1.0 - smoothstep(0.5, 1.0, r));
  let streak = 0.55 * exp(-abs(v.p.y) * 60.0) * sq(1.0 - min(abs(v.p.x), 1.0));
  return v.tint.rgb * (rays * 1.1 + core + streak);
}

@fragment
fn fs_main(v: V) -> @location(0) vec4f {
  let fine = max(fwidth(v.p.x), 1e-3);
  let kind = u32(v.look.x); let age = v.look.y; let seed = v.look.z; let under = how.view.x;
  let open = uncovered(v.world, v.shape.y, under);
  if (open <= 0.0) { discard; }
  var c = vec4f(0.0); let r = length(v.p);
  switch (kind) {
    case SPARK, EMBER, DUST, MOLTEN, DROPLET: {
      // A spark is thinner and darker the further its tail is behind.
      let thin = select(1.0, 1.0 + 2.4 * sat(0.45 - 0.5 * v.p.x) * sat((v.shape.x - 1.5) * 0.4), kind == SPARK || kind == DUST);
      let d = length(vec2f(max(abs(v.p.x) * v.shape.x - (v.shape.x - 1.0), 0.0), v.p.y * thin));
      let head = mix(1.0, sat(0.5 + 0.5 * v.p.x) * 1.5, sat((v.shape.x - 1.5) * 0.4) * f32(kind == SPARK || kind == DUST));
      let body = select(exp(-d * d * 3.2) * (1.0 - smoothstep(0.8, 1.0, d)), 1.0 - smoothstep(0.55, 1.0, d), kind == MOLTEN || kind == DROPLET);
      c = v.tint * body * head;
      if (thin > 1.0 && v.look.w < 0.5) { c = vec4f(c.rgb * mix(vec3f(1.0, 0.45, 0.2), vec3f(1.0), sat(0.6 + 0.5 * v.p.x)), c.a); }
      if (kind == MOLTEN) { c = vec4f(c.rgb * (0.35 + 1.5 * exp(-d * d * 4.0)), c.a); }
      if (kind == DROPLET) { c = vec4f(c.rgb * (0.45 + 1.3 * smoothstep(0.1, 0.8, v.p.y * 0.5 + 0.5)), c.a); }
    }
    case INK: {
      let q = vec2f(v.p.x * v.shape.x, v.p.y); let wave = noise2(q * 2.3 + seed * 50.0) - 0.5;
      let d = length(vec2f(max(abs(q.x) - (v.shape.x - 1.0), 0.0), q.y * (1.0 + 0.6 * sat(-v.p.x)))) + wave * 0.75;
      c = v.tint * (1.0 - smoothstep(0.62, 0.72, d));
    }
    case SHARD: { c = shard(v, fine); }
    case MIST: {
      let q = v.p * 1.5 + seed * 37.0;
      let cloud = fbm2(q + vec2f(0.0, -v.shape.z * 0.7) + noise2(q * 1.7) * 0.8, 4);
      c = v.tint * smoothstep(0.22, 0.85, cloud) * (1.0 - smoothstep(0.25, 1.0, r)) * 0.85;
    }
    case RING: {
      let crest = exp(-sq((r - 0.80) * 11.0)); let trough = exp(-sq((r - 0.58) * 10.0)) + 0.6 * exp(-sq((r - 0.96) * 22.0));
      c = vec4f(v.tint.rgb * crest, v.tint.a * trough * 0.55 + select(0.0, v.tint.a * crest, v.look.w > 0.5 && v.look.w < 1.5));
      c *= 1.0 - smoothstep(0.94, 1.0, r);
    }
    case FLARE: { c = vec4f(flare(v), 0.0); }
    case HALO: {
      let wide = mix(0.10, 0.018, sqrt(age)); let d = (r - 0.86) / wide;
      let grit = 0.55 + 0.75 * noise2(vec2f(atan2(v.p.y, v.p.x) * 9.0, seed * 30.0 + v.shape.z * 9.0));
      let inner = sat((r - 0.35) / 0.51) * step(r, 0.86) * 0.05;
      c = vec4f(v.tint.rgb * (exp(-d * d) * grit + inner), 0.0);
    }
    default: {}
  }
  if (under > 0.5) {
    // Waves tear the image into bands.
    let bands = noise2(vec2f(v.world.x * 5.0, v.world.y * 34.0 + scene.clock.x * 2.4));
    c *= v.shape.w * smoothstep(0.18, 0.62, bands);
  }
  return max(c, vec4f(0.0)) * open;
}
