// Trace a horizontal layer of water vapour above the canyon. Lengths are
// in kilometres, so a low ray travels farther through the same layer.
override width: u32;
override height: u32;
override sunAngle: f32;
@group(0) @binding(0) var field: texture_3d<f32>;
@group(0) @binding(1) var linearRepeat: sampler;
@group(0) @binding(2) var<storage, read_write> panorama: array<u32>;

fn noise(p: vec3f) -> f32 {
  return textureSampleLevel(field, linearRepeat, p / 64.0, 0.0).r;
}

fn vapour(p: vec3f) -> f32 {
  let base = smoothstep(0.92, 1.08, p.y);
  let top = 1.0 - smoothstep(1.12, 1.64, p.y);
  let q = p * vec3f(1.4, 2.7, 1.64) + vec3f(15, 24, 40);
  let shape = 0.56 * noise(q) + 0.44 * noise(q * 2.4);
  return (shape - 0.436) * base * top;
}

// Integrate extinction toward the sun separately for each lit sample.
// The growing step size keeps the small, bright rims along the cloud edge.
fn transmission(p: vec3f, sun: vec3f) -> f32 {
  var density = 0.0;
  var distance = 0.0;
  var stride = 0.06;
  for (var i = 0; i < 5; i++) {
    distance += stride;
    density += max(0.0, vapour(p + distance * sun)) * stride;
    stride *= 1.7;
  }
  return exp(-24.0 * density);
}

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec2f(id.xy) + 0.5) / vec2f(f32(width), f32(height));
  let angle = uv.x * 6.2831853;
  let ray = normalize(vec3f(sin(angle), uv.y, -cos(angle)));
  let sun = normalize(vec3f(sin(sunAngle), 0.14, -cos(sunAngle)));
  let index = id.y * width + id.x;
  panorama[index] = 0u;
  if (uv.y < 0.065) { return; }

  let warmth = pow(max(0.0, dot(ray, sun)), 8.0);
  let skylight = mix(vec3f(0.14, 0.19, 0.32), vec3f(0.55, 0.34, 0.28), warmth);
  let direct = mix(vec3f(1.24, 0.63, 0.32), vec3f(1.8, 1.16, 0.42), warmth);
  let step = 0.72 / (ray.y * 32.0);
  var colour = vec3f(0);
  var clear = 1.0;
  for (var i = 0; i < 32; i++) {
    let p = ray * (0.92 / ray.y + (f32(i) + 0.5) * step);
    let bulk = vapour(p);
    if (bulk <= 0.0) { continue; }
    let detail = 0.11 * noise(p * 9.1) + 0.07 * noise(p * 24.0) + 0.048 * noise(p * 62.0);
    let density = max(0.0, bulk - detail);
    if (density <= 0.0) { continue; }
    let opacity = 1.0 - exp(-25.0 * density * step);
    colour += clear * opacity * (skylight + direct * transmission(p, sun));
    clear *= 1.0 - opacity;
    if (clear < 0.01) { break; }
  }

  // Store premultiplied linear light at half exposure to retain silver rims.
  let haze = 0.88 * smoothstep(0.075, 0.23, uv.y);
  panorama[index] = pack4x8unorm(haze * vec4f(0.5 * colour, 1.0 - clear));
}
