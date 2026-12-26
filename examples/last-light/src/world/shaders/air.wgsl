// What the sun does to the air itself: shafts between the trees, and light on smoke and dust. Follows sun.wgsl.
// Whether the sun reaches a point in the air. One read is enough, because many of them are averaged.
fn beam(p: vec3f) -> f32 {
  if (rim(suns.wide.project(p)) < .98) { return suns.wide.lit(p, vec3f(0.)); }
  return suns.still.lit(p, vec3f(0.));
}
// How much light small grains throw on towards the camera (Henyey and Greenstein). `toward` is 1 when one looks at the sun.
fn scatter(toward: f32, forward: f32) -> f32 {
  let g2 = forward * forward;
  return (1. - g2) / (4. * PI * pow(max(1. + g2 - 2. * forward * toward, 1e-4), 1.5));
}
