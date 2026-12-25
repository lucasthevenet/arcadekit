// Moves the vertices of one rider with its bones. Positions are relative to the rider, so that they stay exact far
// away from the middle of the world.
struct Sizes {
  all: u32,
  cloth: u32,                // the first vertices are cloth
  poses: u32,
  step: f32,                 // metres in one step of a fold
  wind: vec4f,               // the way the air streams past the rider. w: how high loose cloth flutters, in metres
  lag: vec4f,                // how far loose cloth trails behind the body. w: how far the ripples have run
  pivot: vec4f,              // the body, but not the board, grows from here. w: how much
  build: vec4f,              // x: metres to take off a limb and the trunk all round
  shares: array<vec4f, 15>   // how much of each pose is in each part of the body: 12 poses a part
}
struct Rest {
  p: vec3f, owners: u32,     // the bone with the greatest share comes first
  shares: u32, n: u32,
  traits: u32,               // stuff, how loose it hangs, whether it grows with the body, and how much it thins
  zones: u32                 // two parts of the body, and the share of the second
}
struct Point { p: vec3f, n: u32 }

@group(0) @binding(0) var<uniform> sizes: Sizes;
@group(0) @binding(1) var<storage, read> resting: array<Rest>;
@group(0) @binding(2) var<storage, read> bones: array<array<vec4f, 2>>; // dual quaternions
@group(0) @binding(3) var<storage, read> folds: array<u32>;             // for each point of cloth, one for each pose
@group(0) @binding(4) var<storage, read> fans: array<u32>;              // where a point's faces start, then the faces
@group(0) @binding(5) var<storage, read_write> points: array<Point>;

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
// Where the cloth lies in the pose of now: a mix of the ways it was hung.
fn fold(vertex: u32, zones: u32) -> vec3f {
  let one = (zones & 15u) * 3u; let two = ((zones >> 4u) & 15u) * 3u; let t = f32((zones >> 8u) & 255u) / 255.;
  var sum = vec3f(0.);
  for (var i = 0u; i < sizes.poses; i++) {
    let share = mix(sizes.shares[one + i / 4u][i % 4u], sizes.shares[two + i / 4u][i % 4u], t);
    if (share == 0.) { continue; }
    let packed = bitcast<i32>(folds[vertex * sizes.poses + i]);
    sum += share * vec3f(vec3i(extractBits(packed, 0u, 11u), extractBits(packed, 11u, 11u), 2 * (packed >> 22u)));
  }
  return sum * sizes.step;
}
// Ripples that the wind drives along the cloth on the side that it leaves.
fn ripple(p: vec3f, n: vec3f, loose: f32) -> f32 {
  let along = dot(p, sizes.wind.xyz); let across = p - sizes.wind.xyz * along; let run = along * 26. - sizes.lag.w;
  let bent = sin(dot(across, vec3f(11., 17., -13.)) + run * .31) * 1.2;
  let wave = sin(run + bent) + .45 * sin(run * 1.9 - bent * 1.7 + dot(across, vec3f(-19., 23., 21.)));
  let lee = smoothstep(-.35, .6, dot(n, sizes.wind.xyz));
  return max(sizes.wind.w * (.25 + .75 * lee) * wave, -.012) * loose;
}

@compute @workgroup_size(64) fn move_points(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sizes.all) { return; }
  let rest = resting[id.x]; let n = open_normal(rest.n); let shares = unpack4x8unorm(rest.shares);
  let traits = unpack4x8unorm(rest.traits);
  var p = rest.p - n * sizes.build.x * traits.w;
  if (id.x < sizes.cloth) { p += fold(id.x, rest.zones); }
  // Neighbours share their greatest bone or one next to it, so none of them flips the blend, however far a limb turns.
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
  var at = mix(placed(real, dual, p), straight, .5); let out = turned(real, n);
  if (traits.y > 0.) {
    // Cloth can trail away from the body but not into it.
    let into = min(dot(sizes.lag.xyz, out), 0.);
    at += (sizes.lag.xyz - out * into) * traits.y * traits.y + out * ripple(at, out, traits.y);
  }
  at += (at - sizes.pivot.xyz) * sizes.pivot.w * traits.z;
  points[id.x] = Point(at, close(out, .5));
}

// Cloth creases as it moves, so its normals come from the faces around each vertex.
@compute @workgroup_size(64) fn turn_normals(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= sizes.cloth) { return; }
  let p = points[id.x].p; var n = vec3f(0.); var around = vec3f(0.); var reach = 0.;
  let first = fans[id.x]; let last = fans[id.x + 1u];
  for (var i = first; i < last; i += 2u) {
    let a = points[fans[i]].p - p; let b = points[fans[i + 1u]].p - p;
    n += cross(a, b); around += a + b; reach += dot(a, a) + dot(b, b);
  }
  n = normalize(n + vec3f(0., 1e-12, 0.));
  // Where the neighbours lie above a point, it is in a crease.
  points[id.x].n = close(n, .5 - dot(around, n) / max(reach, 1e-9) * .018);
}
