// The backdrop is painted once per stage into a map that spends most of its pixels straight ahead, on the horizon.

fn squeeze(x: f32, a: f32) -> f32 { return x * (a + (1.0 - a) * x * x); }
fn unsqueeze(x: f32, a: f32) -> f32 {
  let p = a / (1.0 - a); let q = x / (1.0 - a);
  let k = sqrt(p / 3.0);
  return 2.0 * k * sinh(asinh(q / (2.0 * k * k * k)) / 3.0);
}
fn skyRay(uv: vec2f) -> vec3f {
  let lon = squeeze(uv.x * 2.0 - 1.0, 0.36) * PI;
  let lat = squeeze(1.0 - uv.y * 2.0, 0.4) * PI * 0.5;
  return vec3f(sin(lon) * cos(lat), sin(lat), -cos(lon) * cos(lat));
}
fn skyAt(rd: vec3f) -> vec2f {
  let lon = atan2(rd.x, -rd.z) / PI;
  let lat = asin(clamp(rd.y, -1.0, 1.0)) / (PI * 0.5);
  return vec2f(unsqueeze(lon, 0.36) * 0.5 + 0.5, 0.5 - unsqueeze(lat, 0.4) * 0.5);
}

/** Where the painted sun, the moon and the gap in the storm are. The light that falls on the fighters comes from
 * `scene.sun`, which stands further to the side to give them an edge. */
fn orb(stage: u32) -> vec3f {
  switch stage {
    case 0u: { return normalize(vec3f(0.135, 0.128, -1.0)); }
    case 1u: { return normalize(vec3f(0.150, 0.190, -1.0)); }
    default: { return normalize(vec3f(-0.200, 0.030, -1.0)); }
  }
}
