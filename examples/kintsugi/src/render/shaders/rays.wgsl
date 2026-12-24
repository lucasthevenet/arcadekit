// The whole scene behind one ray query, and the material of whatever it hit. Play and photo mode share this.
fn trace(ro: vec3f, rd: vec3f, near: f32, far: f32, steps: i32) -> Hit {
  var hit = traceParts(ro, rd, near, far, steps);
  let cord = traceCords(ro, rd, near, hit.t);
  if (cord.part >= 0) { hit = cord; }
  let stage = traceStage(ro, rd, near, hit.t);
  if (stage < hit.t) { hit = Hit(stage, STAGE, ro + rd * stage); }
  return hit;
}

struct Point { p: vec3f, n: vec3f, m: Material, close: f32 }
fn resolve(hit: Hit, ro: vec3f, rd: vec3f, fine: bool) -> Point {
  let p = ro + rd * hit.t;
  if (hit.part >= STAGE) {
    let n = stageNormal(p);
    let m = stageMaterial(p, n);
    return Point(p, n, m, 1.0);
  }
  if (hit.part >= CORD) {
    let c = scene.cords[hit.part - CORD];
    let ba = c.b.xyz - c.a.xyz;
    let along = sat(dot(p - c.a.xyz, ba) / dot(ba, ba));
    let n = normalize(p - c.a.xyz - ba * along);
    return Point(p, n, Material(vec3f(0.62, 0.025, 0.02), 0.65, 0.0, 0.0, 0.3, vec3f(0.0)), 1.0);
  }
  let i = u32(hit.part);
  let n = partNormal(i, hit.local);
  return Point(p, n, skin(i, hit.local, n, fine), 1.0);
}
