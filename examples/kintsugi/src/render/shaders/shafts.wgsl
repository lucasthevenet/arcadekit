// Light from the disc of the sun that streams past whatever stands in front of it. The first pass gathers the bright sky
// along the way to the sun, the second closes the gaps between its steps.
struct Shafts { sun: vec4f, how: vec4f } // uv, share of the way, 1 for the first pass; then the least and the full brightness
@group(0) @binding(0) var<uniform> shafts: Shafts;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;

fn light(uv: vec2f) -> vec3f {
  let s = textureSampleLevel(source, linear, uv, 0.0);
  if (shafts.sun.w < 0.5) { return s.rgb; }
  let brightness = max(s.r, max(s.g, s.b)); // a red sun is bright although it has little luminance
  let inside = all(uv > vec2f(0.0)) && all(uv < vec2f(1.0));
  return min(s.rgb, vec3f(9.0)) * smoothstep(380.0, 399.0, s.a) * smoothstep(shafts.how.x, shafts.how.y, brightness) * f32(inside);
}
@fragment
fn fs_main(@builtin(position) pixel: vec4f, @location(0) uv: vec2f) -> @location(0) vec4f {
  let way = (shafts.sun.xy - uv) * shafts.sun.z;
  let offset = fract(52.9829189 * fract(dot(pixel.xy, vec2f(0.06711056, 0.00583715))));
  var sum = vec3f(0.0); var weight = 0.0;
  for (var i = 0; i < 18; i++) {
    let along = (f32(i) + offset) / 18.0; let w = 1.0 - along * 0.55 * shafts.sun.w;
    sum += light(uv + way * along) * w; weight += w;
  }
  return vec4f(sum / weight, 1.0);
}
