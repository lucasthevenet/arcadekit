// Stage pieces small enough to bake: stone lanterns, rocks and paper boats.
fn prop(kind: u32, p: vec3f) -> Sculpt {
  var s = clay(1.0);
  switch kind {
    case 0u: { s.d = sdEllipsoid(p, vec3f(0.6, 0.3, 0.45)) + 0.05 * (fbm3(p * 5.0, 4) - 0.5); }
    default: {}
  }
  return s;
}
