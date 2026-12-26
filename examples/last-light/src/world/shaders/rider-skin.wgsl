// Moves the vertices of both riders with their bones. Positions are relative to the rider, so that they stay exact far
// away from the middle of the world. riders.ts gives the numbers of points, cloth and poses, and the metres in one step of
// a fold. Of each point at rest it has eight words: the place, four bones with the greatest share first, their shares,
// the normal, then stuff, how loose it hangs, whether it grows with the body and how much it thins, and at last two parts
// of the body and the share of the second.
fn word(v: u32, i: u32) -> u32 { return tables.outfit.read.word(v * 8u + i); }
fn bone_at(rider: u32, i: u32) -> array<vec4f, 2> { // dual quaternions
  return array(tables.bones.read.turn(rider * BONES + i), tables.bones.read.move(rider * BONES + i));
}
// How much of each pose is in each part of the body: 12 poses a part.
fn posed(rider: u32, i: u32) -> vec4f { return tables.poses.read.share(rider * 15u + i); }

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
fn fold(rider: u32, vertex: u32, zones: u32) -> vec3f {
  let one = (zones & 15u) * 3u; let two = ((zones >> 4u) & 15u) * 3u; let t = f32((zones >> 8u) & 255u) / 255.;
  var sum = vec3f(0.);
  for (var i = 0u; i < POSES; i++) {
    let share = mix(posed(rider, one + i / 4u)[i % 4u], posed(rider, two + i / 4u)[i % 4u], t);
    if (share == 0.) { continue; }
    let packed = bitcast<i32>(tables.folds.read.step(vertex * POSES + i));
    sum += share * vec3f(vec3i(extractBits(packed, 0u, 11u), extractBits(packed, 11u, 11u), 2 * (packed >> 22u)));
  }
  return sum * FOLD_STEP;
}
// Ripples that the wind drives along the cloth on the side that it leaves.
fn ripple(rider: u32, p: vec3f, n: vec3f, loose: f32) -> f32 {
  let wind = tables.bodies.read.wind(rider); let lag = tables.bodies.read.lag(rider);
  let along = dot(p, wind.xyz); let across = p - wind.xyz * along; let run = along * 26. - lag.w;
  let bent = sin(dot(across, vec3f(11., 17., -13.)) + run * .31) * 1.2;
  let wave = sin(run + bent) + .45 * sin(run * 1.9 - bent * 1.7 + dot(across, vec3f(-19., 23., 21.)));
  let lee = smoothstep(-.35, .6, dot(n, wind.xyz));
  return max(wind.w * (.25 + .75 * lee) * wave, -.012) * loose;
}

struct Moved { p: vec3f, n: u32 }
fn move_point(rider: u32, v: u32) -> Moved {
  let owners = word(v, 3u); let n = open_normal(word(v, 5u)); let shares = unpack4x8unorm(word(v, 4u));
  let traits = unpack4x8unorm(word(v, 6u)); let lag = tables.bodies.read.lag(rider).xyz;
  let pivot = tables.bodies.read.pivot(rider);
  var p = bitcast<vec3f>(vec3u(word(v, 0u), word(v, 1u), word(v, 2u))) - n * tables.bodies.read.build(rider).x * traits.w;
  if (v < CLOTH) { p += fold(rider, v, word(v, 7u)); }
  // Neighbours share their greatest bone or one next to it, so none of them flips the blend, however far a limb turns.
  let first = bone_at(rider, owners & 255u);
  var real = vec4f(0.); var dual = vec4f(0.); var straight = vec3f(0.);
  for (var i = 0u; i < 4u; i++) {
    let share = shares[i]; if (share == 0.) { continue; }
    let bone = bone_at(rider, (owners >> (8u * i)) & 255u);
    let signed_share = select(share, -share, dot(bone[0], first[0]) < 0.);
    real += bone[0] * signed_share; dual += bone[1] * signed_share;
    straight += placed(bone[0], bone[1], p) * share;
  }
  let size = 1. / length(real); real *= size; dual *= size;
  // One blend swells a sharp bend and the other thins it. Flesh lies between them.
  var at = mix(placed(real, dual, p), straight, .5); let out = turned(real, n);
  if (traits.y > 0.) {
    // Cloth can trail away from the body but not into it.
    let into = min(dot(lag, out), 0.);
    at += (lag - out * into) * traits.y * traits.y + out * ripple(rider, at, out, traits.y);
  }
  at += (at - pivot.xyz) * pivot.w * traits.z;
  return Moved(at, close(out, .5));
}
