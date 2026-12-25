// Moves the vertices of one rider with its bones. Positions are relative to the rider, so that they stay exact far
// away from the middle of the world.
struct Sizes {
  all: u32,
  cloth: u32,             // the first vertices are cloth, and the first of them the shirt
  bend: f32,              // turns metres of hollow into a share of the deepest crease
  shirt: u32,
  wind: vec4f,            // the way the air streams along the resting shirt. w: how high the cloth ripples, in metres
  way: vec4f,             // x: how far the ripples have run
  folds: array<vec4f, 3>, // how deep each kind of crease is: shirt, left leg, right leg
  seat: array<Bar, 7>     // what the tail of the shirt hangs over
}
struct Bar { start: vec3f, radius: f32, along: vec3f, scale: f32 } // scale: one over the length squared
struct Rest {
  p: vec3f, owners: u32,
  shares: u32, n: u32, traits: u32, folds: u32
}
struct Point { p: vec3f, n: u32 }

@group(0) @binding(0) var<uniform> sizes: Sizes;
@group(0) @binding(1) var<storage, read> resting: array<Rest>;
@group(0) @binding(2) var<storage, read> bones: array<array<vec4f, 2>>; // dual quaternions
@group(0) @binding(3) var<storage, read> net: array<vec4f>;
@group(0) @binding(4) var<storage, read> ties: array<array<vec4u, 2>>;  // for the shirt: 8 points of the net, 8 shares
@group(0) @binding(5) var<storage, read> fans: array<u32>;              // where a point's faces start, then the faces
@group(0) @binding(6) var<storage, read_write> points: array<Point>;

fn open_normal(packed: u32) -> vec3f {
  let e = unpack2x16snorm(packed); let z = 1. - abs(e.x) - abs(e.y); let t = max(-z, 0.);
  return normalize(vec3f(e.x - sign(e.x) * t, e.y - sign(e.y) * t, z));
}
// A direction in 24 bits. The other 8 say how the surface bends: 0 deep in a crease, 128 flat, 255 on a sharp ridge.
fn close(n: vec3f, bend: f32) -> u32 {
  let e = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  let folded = (1. - abs(e.yx)) * select(vec2f(-1.), vec2f(1.), e >= vec2f(0.));
  let q = vec2u((select(folded, e, n.z >= 0.) * .5 + .5) * 4095. + .5);
  return q.x | (q.y << 12u) | (u32(clamp(bend, 0., 1.) * 255. + .5) << 24u);
}
fn turned(q: vec4f, v: vec3f) -> vec3f { let t = 2. * cross(q.xyz, v); return v + q.w * t + cross(q.xyz, t); }
fn placed(real: vec4f, dual: vec4f, v: vec3f) -> vec3f {
  return turned(real, v) + 2. * (real.w * dual.xyz - dual.w * real.xyz + cross(real.xyz, dual.xyz));
}

// Folds that the wind drives along the cloth: narrow valleys between round ridges, bent and broken up on their way.
fn ripple(p: vec3f) -> f32 {
  let along = dot(p, sizes.wind.xyz) - sizes.way.x; let q = p - sizes.wind.xyz * dot(p, sizes.wind.xyz);
  let wave = vec2f(dot(q, vec3f(17., 23., 13.)) + along * 5., dot(q, vec3f(-31., 11., 37.)) - along * 9. + 1.7);
  let bent = dot(sin(wave), vec2f(.9, .5));
  let wide = 1. - 2. * sqrt(abs(sin(along * 21. + bent))); let small = sin(along * 57. + bent * 2.3 + 1.1);
  let patchy = .55 + .45 * sin(dot(q, vec3f(9., -15., 12.)) + along * 3.1);
  return sizes.wind.w * patchy * (wide + .35 * small) * (1. - .6 * smoothstep(.19, .28, abs(p.x)));
}

@compute @workgroup_size(64) fn move_points(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sizes.all) { return; }
  let rest = resting[id.x]; let n = open_normal(rest.n); let shares = unpack4x8unorm(rest.shares);
  let zone = (rest.traits >> 8u) & 255u;
  var p = rest.p;
  if (id.x < sizes.cloth) { p += n * dot(unpack4x8snorm(rest.folds), sizes.folds[zone]); }
  if (id.x < sizes.shirt) { p += n * ripple(p) * f32((rest.traits >> 16u) & 255u) / 255.; }
  let first = bones[rest.owners & 255u];
  var real = vec4f(0.); var dual = vec4f(0.); var straight = vec3f(0.);
  for (var i = 0u; i < 4u; i++) {
    let share = shares[i]; if (share == 0.) { continue; }
    let bone = bones[(rest.owners >> (8u * i)) & 255u];
    let signed_share = select(share, -share, dot(bone[0], first[0]) < 0.);
    real += bone[0] * signed_share; dual += bone[1] * signed_share;
    straight += placed(bone[0], bone[1], p) * share;
  }
  let size = 1. / length(real); real *= size; dual *= size;
  // One blend swells a sharp bend and the other thins it. Flesh lies between them.
  var at = mix(placed(real, dual, p), straight, .5);
  if (id.x < sizes.shirt) {
    let tie = ties[id.x];
    for (var i = 0u; i < 4u; i++) {
      let two = vec2u(tie[0][i], tie[0][i] >> 16u) & vec2u(65535u); let share = unpack2x16unorm(tie[1][i]);
      at += net[two.x].xyz * share.x + net[two.y].xyz * share.y;
    }
    // Between the points of the net the tail could sink into the jeans.
    if (((rest.traits >> 16u) & 255u) > 110u) {
      for (var i = 0u; i < 7u; i++) {
        let bar = sizes.seat[i]; let out = at - bar.start;
        let off = out - bar.along * clamp(dot(out, bar.along) * bar.scale, 0., 1.); let d = length(off);
        at += off * (max(bar.radius, d) / max(d, 1e-4) - 1.);
      }
    }
  }
  points[id.x] = Point(at, close(turned(real, n), .5));
}

// Cloth creases as it moves, so its normals come from the faces around each vertex.
@compute @workgroup_size(64) fn turn_normals(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sizes.cloth) { return; }
  let p = points[id.x].p; var n = vec3f(0.); var around = vec3f(0.);
  let first = fans[id.x]; let last = fans[id.x + 1u];
  for (var i = first; i < last; i += 2u) {
    let a = points[fans[i]].p - p; let b = points[fans[i + 1u]].p - p;
    n += cross(a, b); around += a + b;
  }
  n = normalize(n + vec3f(0., 1e-12, 0.));
  // Where the neighbours lie above a point, it is in a crease.
  points[id.x].n = close(n, .5 - dot(around, n) / f32(max(last - first, 1u)) * sizes.bend);
}
