// The bloom that damp evening air makes around a lamp. It faces the camera and fades as the lamp turns away.
struct Glow { p: vec3f, color: vec3f }
fn halo(lamp: vec3f, wide: f32, way: vec3f, color: vec3f, uv: vec2f) -> Glow {
  let ray = frame.eye - lamp; let far = length(ray); let eye = ray / max(far, .001);
  let facing = clamp(dot(way, eye), 0., 1.);
  // Far away a lamp is smaller than a pixel, but the eye still sees it shine.
  let size = max(wide, far * dot_wide() * 7.);
  let side = normalize(cross(vec3f(0., 1., 0.), eye)); let up = cross(eye, side);
  let p = lamp + eye * min(.5, far * .4) + (side * uv.x + up * uv.y) * size;
  // Near by the lens itself is bright enough. Further off the halo has to stand for it.
  let strength = pow(facing, 3.) * mix(.08, 1., ramp(3., 40., far));
  let keep = exp(-far * frame.horizon.w * 2.);
  return Glow(p, color * strength * keep);
}
fn bloom(uv: vec2f, color: vec3f) -> vec4f {
  let r = length(uv); let edge = max(1. - r, 0.);
  let core = exp(-r * r * 26.) * 1.6; let veil = pow(edge, 3.) * .5;
  return vec4f(color * (core + veil), 1.);
}
