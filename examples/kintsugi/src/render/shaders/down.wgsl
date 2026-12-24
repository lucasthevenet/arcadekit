struct Level { texel: vec4f } // xy source texel, z 1 for the first level
@group(0) @binding(0) var<uniform> level: Level;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
fn tap(uv: vec2f, x: f32, y: f32) -> vec3f {
  let c = min(textureSampleLevel(source, linear, uv + vec2f(x, y) * level.texel.xy, 0.0).rgb, vec3f(40.0));
  if (level.texel.z < 0.5) { return c; }
  // Only what is bright spreads, or a haze lies over the shadows. What is far too bright is held back.
  let most = max(c.r, max(c.g, c.b));
  return c * most / ((most + 1.1) * (1.0 + 0.22 * most));
}
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  var c = tap(uv, 0.0, 0.0) * 0.125;
  c += (tap(uv, -1.0, -1.0) + tap(uv, 1.0, -1.0) + tap(uv, -1.0, 1.0) + tap(uv, 1.0, 1.0)) * 0.125;
  c += (tap(uv, -2.0, 0.0) + tap(uv, 2.0, 0.0) + tap(uv, 0.0, -2.0) + tap(uv, 0.0, 2.0)) * 0.0625;
  c += (tap(uv, -2.0, -2.0) + tap(uv, 2.0, -2.0) + tap(uv, -2.0, 2.0) + tap(uv, 2.0, 2.0)) * 0.03125;
  return vec4f(c, 1.0);
}
