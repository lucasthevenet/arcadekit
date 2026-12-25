// The sculptures live in one 3D texture as 64 bricks. Red holds the distance to the surface as it stands now, green
// the distance to the surface before it was damaged, blue the glowing region, alpha the painted region.
const BRICK = 48.0;
const SLOTS = vec3f(8.0, 8.0, 1.0);

fn brick(slot: f32, local: vec3f, size: vec3f) -> vec3f {
  let s = u32(slot);
  let cell = vec3f(f32(s % 8u), f32(s / 8u), 0.0);
  return (cell * BRICK + clamp(local / size * 0.5 + 0.5, vec3f(0.0), vec3f(1.0)) * (BRICK - 1.0) + 0.5) / (SLOTS * BRICK);
}
