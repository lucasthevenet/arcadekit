// Cloth creases as it moves, so its normals come from the faces around each vertex. Follows rider-skin.wgsl.
fn crease(rider: u32, v: u32) -> u32 {
  let start = rider * POINTS; let p = moved.p(start + v); var n = vec3f(0.); var around = vec3f(0.); var reach = 0.;
  let first = tables.fans.read.word(v); let last = tables.fans.read.word(v + 1u);
  for (var i = first; i < last; i += 2u) {
    let a = moved.p(start + tables.fans.read.word(i)) - p; let b = moved.p(start + tables.fans.read.word(i + 1u)) - p;
    n += cross(a, b); around += a + b; reach += dot(a, a) + dot(b, b);
  }
  n = normalize(n + vec3f(0., 1e-12, 0.));
  // Where the neighbours lie above a point, it is in a crease.
  return close(n, .5 - dot(around, n) / max(reach, 1e-9) * .018);
}
