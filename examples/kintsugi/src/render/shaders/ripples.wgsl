#include "math.wgsl"
// A height field over the arena. Red is height, green is speed.
struct Drops {
  step: vec4f,                // damping, spread, count, length in sixtieths of a second
  drops: array<vec4f, 32>,    // x, z, radius, push
  pond: vec4f,                // x, z, width, depth
}
@group(0) @binding(0) var<uniform> pool: Drops;
@group(0) @binding(1) var before: texture_2d<f32>;
@group(0) @binding(2) var after: texture_storage_2d<rgba16float, write>;

fn height(p: vec2i, size: vec2i) -> f32 { return textureLoad(before, clamp(p, vec2i(0), size - 1), 0).x; }

@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(textureDimensions(before)); let p = vec2i(id.xy);
  let here = textureLoad(before, p, 0);
  let around = (height(p + vec2i(1, 0), size) + height(p - vec2i(1, 0), size) + height(p + vec2i(0, 1), size) + height(p - vec2i(0, 1), size)) * 0.2 +
    (height(p + vec2i(1, 1), size) + height(p + vec2i(1, -1), size) + height(p + vec2i(-1, 1), size) + height(p + vec2i(-1, -1), size)) * 0.05;
  // The length of the step scales every change, so the waves run as fast on any display.
  let long = pool.step.w;
  var speed = (here.y + (around - here.x) * pool.step.y * long) * pow(pool.step.x, long);
  let at = pool.pond.xy + (vec2f(id.xy) + 0.5) / vec2f(size) * pool.pond.zw;
  for (var i = 0u; i < u32(pool.step.z); i++) {
    let drop = pool.drops[i];
    let d = distance(at, drop.xy) / drop.z;
    speed += drop.w * (1.0 - 1.6 * d * d) * exp(-d * d * 1.6);
  }
  let edge = vec2f(min(p, size - 1 - p)) / 24.0;
  let calm = clamp(min(edge.x, edge.y), 0.0, 1.0);
  textureStore(after, p, vec4f((here.x + speed * long) * pow(mix(0.9, 1.0, calm) * 0.9992, long), speed, 0.0, 0.0));
}
