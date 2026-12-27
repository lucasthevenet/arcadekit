struct Clip { middle: vec2f, reach: vec2f, turn: vec2f, outer: f32, none: f32 }
// The size of the surface, and how many pixels one unit of it is.
@group(0) @binding(0) var<uniform> screen: vec3f;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;
@group(0) @binding(3) var<storage, read> clips: array<Clip>;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) tint: vec4f,
  @location(2) radial: vec2f,
  @location(3) @interpolate(flat) kind: u32,
  @location(4) point: vec2f,
  @location(5) local: vec2f,
  @location(6) @interpolate(flat) reach: vec2f,
  @location(7) @interpolate(flat) look: vec4f,
}

// params: the cosine and sine of its rotation, how far a circle fills its quad, and what it is, as bits: 1 only adds to what
// is behind it, 2 has smooth edges, 4 is a circle, 8 is a box with round corners or a line, and above that is its clip.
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
  let kind = u32(params.w);
  var result: Vertex;
  result.position = vec4f(point / screen.xy * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
  result.uv = region.xy + uv * region.zw;
  // Without an alpha of its own it leaves what is behind it as it is.
  result.tint = vec4f(color.rgb * color.a, select(color.a, 0.0, (kind & 1u) != 0u));
  result.radial = 2.0 * local * params.z;
  result.kind = kind;
  result.point = point;
  result.local = local * rect.zw * screen.z;
  result.reach = 0.5 * rect.zw * screen.z;
  result.look = region;
  return result;
}

// How much of a pixel lies at least that far inside an edge, or whether its middle does.
fn inside(depth: f32, fine: bool) -> f32 {
  return select(step(0.0, depth), saturate(0.5 + depth), fine);
}

// Pictures and colors are premultiplied, so a clear pixel does not darken the one beside it.
@fragment fn fs_main(input: Vertex) -> @location(0) vec4f {
  let picture = textureSample(image, filtering, input.uv);
  let radius = length(input.radial);
  let pixel = max(length(vec2f(dpdx(radius), dpdy(radius))), 1e-6);
  let fine = (input.kind & 2u) != 0u;
  var color = picture * input.tint;
  if ((input.kind & 4u) != 0u) {
    color *= inside((1.0 - radius) / pixel, fine);
  } else if ((input.kind & 8u) != 0u) {
    // It is drawn in pixels: how round it is, how wide its line, and the color of that.
    let round = input.look.x * screen.z;
    let away = abs(input.local) - input.reach + round;
    let depth = round - length(max(away, vec2f(0.0))) - min(max(away.x, away.y), 0.0);
    let rgb = vec3f((vec3u(u32(input.look.z)) >> vec3u(16u, 8u, 0u)) & vec3u(255u)) / 255.0;
    let all = select(1.0, inside(depth, fine), round > 0.0);
    let fill = min(all, select(1.0, inside(depth - input.look.y * screen.z, fine), input.look.y > 0.0));
    color = color * fill + vec4f(rgb * input.look.w, input.look.w) * (all - fill);
  }
  for (var i = input.kind / 16u; i != 0u;) {
    let clip = clips[i];
    let away = input.point - clip.middle;
    let at = vec2f(dot(away, clip.turn), clip.turn.x * away.y - clip.turn.y * away.x);
    let deep = (clip.reach - abs(at)) * screen.z;
    let covers = max(min(vec2f(1.0), min(0.5 + deep, 2.0 * clip.reach * screen.z)), vec2f(0.0));
    color *= select(step(0.0, min(deep.x, deep.y)) * f32(min(clip.reach.x, clip.reach.y) > 0.0), covers.x * covers.y, fine);
    i = u32(clip.outer);
  }
  if (all(color == vec4f(0.0))) { discard; }
  return color;
}
