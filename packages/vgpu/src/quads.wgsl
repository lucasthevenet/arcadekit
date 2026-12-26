@group(0) @binding(0) var<uniform> viewport: vec2f;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) tint: vec4f,
  @location(2) radial: vec2f,
  @location(3) @interpolate(flat) soft: f32,
}

// params: the cosine and sine of its rotation, how far a circle fills its quad (0 for anything else), and either 1 for a
// circle with a smooth edge, or -1 for what only adds to what is behind it.
@vertex fn vs_main(
  @builtin(vertex_index) index: u32,
  @location(0) rect: vec4f,
  @location(1) region: vec4f,
  @location(2) color: vec4f,
  @location(3) params: vec4f
) -> Vertex {
  let corners = array<vec2f, 6>(
    vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
    vec2f(0, 1), vec2f(1, 0), vec2f(1, 1)
  );
  let uv = corners[index];
  let local = uv - 0.5;
  let rotation = mat2x2f(params.xy, vec2f(-params.y, params.x));
  let point = rect.xy + 0.5 * rect.zw + rotation * (local * rect.zw);
  var result: Vertex;
  result.position = vec4f(point / viewport * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
  result.uv = region.xy + uv * region.zw;
  // Without an alpha of its own it leaves what is behind it as it is.
  result.tint = vec4f(color.rgb * color.a, select(color.a, 0.0, params.w < 0.0));
  result.radial = 2.0 * local * params.z;
  result.soft = params.w;
  return result;
}

// Pictures and colors are premultiplied, so a clear pixel does not darken the one beside it.
@fragment fn fs_main(input: Vertex) -> @location(0) vec4f {
  let color = textureSample(image, filtering, input.uv) * input.tint;
  let radius = length(input.radial);
  let pixel = max(length(vec2f(dpdx(radius), dpdy(radius))), 1e-6);
  if (input.soft == 0.0 && radius > 1.0) { discard; }
  return color * select(1.0, saturate(0.5 + (1.0 - radius) / pixel), input.soft > 0.0);
}
