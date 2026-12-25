// The fastest movement around each point, so that a fast limb can blur over what stands still next to it.
struct Tile { taps: vec4f } // distance between two taps in uv, taps along one side
@group(0) @binding(0) var<uniform> tile: Tile;
@group(0) @binding(1) var motion: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  var best = vec2f(0.0); let n = i32(tile.taps.z);
  for (var y = 0; y < n; y++) { for (var x = 0; x < n; x++) {
    let v = textureSampleLevel(motion, linear, uv + (vec2f(f32(x), f32(y)) - f32(n - 1) * 0.5) * tile.taps.xy, 0.0).xy;
    if (dot(v, v) > dot(best, best)) { best = v; }
  } }
  return vec4f(best, 0.0, 1.0);
}
