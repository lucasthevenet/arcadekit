@group(1) @binding(0) var color: texture_2d<f32>;
@group(1) @binding(1) var motion: texture_2d<f32>;
@group(1) @binding(2) var history: texture_2d<f32>;
@group(1) @binding(3) var depths: texture_depth_2d;
struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn full(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}
fn squash(c: vec3f) -> vec3f { return c / (1. + luma(c)); }
fn unsquash(c: vec3f) -> vec3f { return c / max(1. - luma(c), 1e-3); }
@fragment fn settle(in: Corner) -> @location(0) vec4f {
  let at = vec2i(in.at.xy); let now = squash(textureLoad(color, at, 0).rgb);
  if (frame.up.w < 0.) { return vec4f(now, 1.); }
  var low = now; var high = now;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let c = squash(textureLoad(color, clamp(at + vec2i(x, y), vec2i(0), vec2i(frame.size.xy) - 1), 0).rgb); low = min(low, c); high = max(high, c);
  } }
  let was = in.uv - textureLoad(motion, at, 0).xy;
  if (any(was < vec2f(0.)) || any(was > vec2f(1.))) { return vec4f(now, 1.); }
  return vec4f(mix(clamp(textureSampleLevel(history, clamped, was, 0.).rgb, low, high), now, .12), 1.);
}
@fragment fn show(in: Corner) -> @location(0) vec4f {
  let c = unsquash(textureSampleLevel(color, clamped, in.uv, 0.).rgb) * .9;
  let x = clamp((c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14), vec3f(0.), vec3f(1.));
  return vec4f(select(1.055 * pow(x, vec3f(1. / 2.4)) - .055, x * 12.92, x < vec3f(.0031308)), 1.);
}
