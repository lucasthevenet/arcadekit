// How far the eye opens.
fn sky_at(uv: vec2f) -> f32 {
  if (any(uv < vec2f(0.)) || any(uv > vec2f(1.))) { return 0.; }
  return select(0., 1., far_at(uv) == FAR);
}
// One pixel that remembers. x: exposure, y: how much of the sun's disc is seen, z: how much of the sky close around it.
fn adapt() -> vec4f {
  var sum = 0.; var weight = 0.;
  for (var y = 0; y < 7; y++) { for (var x = 0; x < 10; x++) {
    let uv = (vec2f(f32(x), f32(y)) + .5) / vec2f(10., 7.); let off = (uv - vec2f(.5, .62)) * vec2f(1.1, 1.5);
    let w = exp(-3.2 * dot(off, off)); sum += w * log2(luma(paints.dimmest(uv).rgb) + .004); weight += w;
  } }
  // Correct only part of the way: dusk should look darker than noon, and a shaded cutting darker than the open road.
  let light = sum / weight; let goal = exp2(clamp((-3.1 - light) * .55, -1.3, 1.3));

  let sun = sun_at();
  var disc = 0.; var near = 0.;
  if (sun.z > 0.) {
    let metre = .5 / frame.spread;
    for (var i = 0; i < 24; i++) {
      let r = sqrt((f32(i) + .5) / 24.); let way = vec2f(cos(f32(i) * TURN), sin(f32(i) * TURN)) * r * metre;
      disc += sky_at(sun.xy + way * .006) / 24.; near += sky_at(sun.xy + way * .06) / 24.;
    }
  }
  let now = vec3f(goal, disc, near); let dt = frame.dt;
  if (dt < 0.) { return vec4f(now, 1.); }
  let was = past.before.pixel(vec2u(0u)).xyz;
  // The eye closes faster than it opens.
  let pace = vec3f(select(1.1, 2.6, now.x < was.x), 22., select(5., 9., now.z < was.z));
  return vec4f(mix(now, was, exp(-pace * dt)), 1.);
}
