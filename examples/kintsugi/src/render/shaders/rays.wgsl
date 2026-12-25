// The whole scene behind one ray query, and the material of whatever it hit. Play and photo mode share this.

/** What the ray meets before `hit` that is not a sculpture. */
fn beyond(ro: vec3f, rd: vec3f, near: f32, start: Hit) -> Hit {
  var hit = start;
  let cord = traceCords(ro, rd, near, hit.t);
  if (cord.part >= 0) { hit = cord; }
  let stage = traceStage(ro, rd, near, hit.t);
  if (stage < hit.t) { hit = Hit(stage, STAGE, ro + rd * stage); }
  return hit;
}
fn trace(ro: vec3f, rd: vec3f, near: f32, far: f32, steps: i32) -> Hit {
  return beyond(ro, rd, near, traceParts(ro, rd, near, far, steps));
}

struct Point {
  p: vec3f,
  n: vec3f,    // for the light
  m: Material,
  face: vec3f, // normal of the surface that rays hit, the way to step off it
}
/** `fine` is for what the eye sees directly. */
fn resolve(hit: Hit, ro: vec3f, rd: vec3f, fine: bool) -> Point {
  let p = ro + rd * hit.t;
  if (hit.part >= STAGE) {
    let n = stageNormal(p);
    let m = stageMaterial(p, n);
    return Point(p, n, m, n);
  }
  if (hit.part >= CORD) {
    let c = scene.cords[hit.part - CORD];
    let ba = c.b.xyz - c.a.xyz;
    let along = sat(dot(p - c.a.xyz, ba) / dot(ba, ba));
    let n = normalize(p - c.a.xyz - ba * along);
    return Point(p, n, Material(vec3f(0.62, 0.025, 0.02), 0.65, 0.0, 0.0, 0.3, vec3f(0.0)), n);
  }
  let i = u32(hit.part);
  let face = partNormal(i, hit.local);
  let seen = study(i, hit.local, face, rd, hit.t, fine);
  return Point(p, seen.n, skin(i, hit.local, seen.n, seen.made), face);
}
