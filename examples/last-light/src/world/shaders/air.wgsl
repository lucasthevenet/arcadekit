// What the sun does to the air itself: shafts between the trees, and light on smoke and dust. Follows sun.wgsl.
const NEAR = .05; // the near plane of math.ts

fn metres(depth: f32) -> f32 { return NEAR / max(depth, 1e-6); }

// Whether the sun reaches a point in the air. One read is enough, because many of them are averaged.
fn beam(p: vec3f) -> f32 {
  let wide = (frame.sun_wide * vec4f(p, 1.)).xyz;
  if (in_map(wide, .02)) { return textureSampleCompareLevel(world_maps, comparing, to_uv(wide), 1, wide.z - .0005); }
  let still = (frame.sun_still * vec4f(p, 1.)).xyz;
  if (!in_map(still, .002)) { return 1.; }
  return textureSampleCompareLevel(still_map, comparing, to_uv(still), still.z - .0006);
}

// How much light small grains throw on towards the camera (Henyey and Greenstein). `toward` is 1 when one looks at the sun.
fn scatter(toward: f32, forward: f32) -> f32 {
  let g2 = forward * forward;
  return (1. - g2) / (4. * PI * pow(max(1. + g2 - 2. * forward * toward, 1e-4), 1.5));
}
