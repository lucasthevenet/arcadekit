// `across` and `down` count from its middle, from -1 to 1. One that is `shut` has no size, and shows nothing.
struct Clip { middle: vec2f, across: vec2f, down: vec2f, outer: f32, shut: f32 }
// The size of the surface, and how many pixels one unit of it is.
@group(0) @binding(0) var<uniform> screen: vec3f;
@group(0) @binding(1) var image: texture_2d<f32>;
@group(0) @binding(2) var filtering: sampler;
@group(0) @binding(3) var<storage, read> clips: array<Clip>;

struct Vertex {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) tint: vec4f,
  @location(2) at: vec2f,
  @location(3) @interpolate(flat) kind: u32,
  @location(4) point: vec2f,
  @location(5) @interpolate(flat) slope: vec4f,
  @location(6) @interpolate(flat) look: vec4f,
  @location(7) @interpolate(flat) half: vec2f,
}

// A quad can lean over, so it is known by its middle and the way from there to its right side, which are in `axis`, and by the
// way to its lower side. `at` counts in those, from -1 to 1. `slope` is how fast it changes from pixel to pixel: across in
// `xy`, and down in `zw`.
//
// params: the way to its lower side, how much wider than high it is made, and what it is, as bits: 1 only adds to what is
// behind it, 2 has smooth edges, 4 is a circle, 8 is a box with round corners or a line, and above that is its clip.
@vertex fn vs_main(
  @builtin(vertex_index) index: u32,
  @location(0) axis: vec4f,
  @location(1) region: vec4f,
  @location(2) color: vec4f,
  @location(3) params: vec4f
) -> Vertex {
  let corners = array<vec2f, 6>(
    vec2f(0, 0), vec2f(1, 0), vec2f(0, 1),
    vec2f(0, 1), vec2f(1, 0), vec2f(1, 1)
  );
  let uv = corners[index];
  let across = axis.zw;
  let down = params.xy;
  let slope = vec4f(down.y, -down.x, -across.y, across.x) / (across.x * down.y - across.y * down.x) / screen.z;
  let kind = u32(params.w);
  // The smooth edge of a circle reaches out of it.
  let at = (2.0 * uv - 1.0) * (1.0 + select(0.0, 1.0, (kind & 6u) == 6u) / reaches(slope));
  let point = axis.xy + at.x * across + at.y * down;
  var result: Vertex;
  result.position = vec4f(point / screen.xy * vec2f(2, -2) + vec2f(-1, 1), 0, 1);
  result.uv = region.xy + uv * region.zw;
  // Without an alpha of its own it leaves what is behind it as it is.
  result.tint = vec4f(color.rgb * color.a, select(color.a, 0.0, (kind & 1u) != 0u));
  result.at = at;
  result.kind = kind;
  result.point = point;
  result.slope = slope;
  result.look = region;
  result.half = vec2f(length(across) / params.z, length(down)) * screen.z;
  return result;
}

// How many pixels the sides are away from the middle, straight on.
fn reaches(slope: vec4f) -> vec2f {
  return 1.0 / vec2f(length(slope.xy), length(slope.zw));
}

// How much of a pixel lies at least that far inside an edge, or whether its middle does.
fn inside(depth: f32, fine: bool) -> f32 {
  return select(step(0.0, depth), saturate(0.5 + depth), fine);
}

// Pictures and colors are premultiplied, so a clear pixel does not darken the one beside it.
@fragment fn fs_main(input: Vertex) -> @location(0) vec4f {
  let picture = textureSample(image, filtering, input.uv);
  let fine = (input.kind & 2u) != 0u;
  var color = picture * input.tint;
  if ((input.kind & 4u) != 0u) {
    let radius = length(input.at);
    let out = input.at / max(radius, 1e-6);
    let pixel = length(out.x * input.slope.xy + out.y * input.slope.zw);
    let thin = min(vec2f(1.0), 2.0 * reaches(input.slope));
    // In the middle there is no way out, and it is as far from the edge as it gets.
    color *= select(1.0, inside((1.0 - radius) / pixel, fine), radius > 1e-6) * select(1.0, thin.x * thin.y, fine);
  } else if ((input.kind & 8u) != 0u) {
    // It has how round it is, how wide its line, and the color of that. All is measured as if the box had not been made
    // wider than high, and then in pixels on the way out.
    let round = input.look.x * screen.z;
    let away = abs(input.at) * input.half - input.half + round;
    let bend = length(max(away, vec2f(0.0)));
    let depth = round - bend - min(max(away.x, away.y), 0.0);
    let way = select(select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), away.x > away.y), away / max(bend, 1e-6), min(away.x, away.y) > 0.0);
    let out = way * sign(input.at) * input.half;
    let pixel = max(length(out.x * input.slope.xy + out.y * input.slope.zw), 1e-6);
    let rgb = vec3f((vec3u(u32(input.look.z)) >> vec3u(16u, 8u, 0u)) & vec3u(255u)) / 255.0;
    let all = select(1.0, inside(depth / pixel, fine), round > 0.0);
    let fill = min(all, select(1.0, inside((depth - input.look.y * screen.z) / pixel, fine), input.look.y > 0.0));
    color = color * fill + vec4f(rgb * input.look.w, input.look.w) * (all - fill);
  }
  for (var i = input.kind / 16u; i != 0u;) {
    let clip = clips[i];
    let away = input.point - clip.middle;
    if (clip.shut > 0.0) { discard; }
    let reach = reaches(vec4f(clip.across, clip.down)) * screen.z;
    let deep = (1.0 - abs(vec2f(dot(away, clip.across), dot(away, clip.down)))) * reach;
    let covers = max(min(vec2f(1.0), min(0.5 + deep, 2.0 * reach)), vec2f(0.0));
    color *= select(step(0.0, min(deep.x, deep.y)), covers.x * covers.y, fine);
    i = u32(clip.outer);
  }
  if (all(color == vec4f(0.0))) { discard; }
  return color;
}
