struct Level { texel: vec4f, tint: vec4f } // xy texel of the smaller level, z how much wider than high; then its colour
@group(0) @binding(0) var<uniform> level: Level;
@group(0) @binding(1) var small: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
fn tap(uv: vec2f, x: f32, y: f32) -> vec3f {
  return textureSampleLevel(small, linear, uv + vec2f(x * level.texel.z, y) * level.texel.xy, 0.0).rgb;
}
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  var c = tap(uv, 0.0, 0.0) * 4.0;
  c += (tap(uv, -1.0, 0.0) + tap(uv, 1.0, 0.0) + tap(uv, 0.0, -1.0) + tap(uv, 0.0, 1.0)) * 2.0;
  c += tap(uv, -1.0, -1.0) + tap(uv, 1.0, -1.0) + tap(uv, -1.0, 1.0) + tap(uv, 1.0, 1.0);
  return vec4f(c / 16.0 * level.tint.rgb, 1.0);
}
