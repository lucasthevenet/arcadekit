// Runs once: blur a picture into its own smaller copies, and gather a sky into nine numbers.
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var smoothly: sampler;

struct Corner { @builtin(position) at: vec4f, @location(0) uv: vec2f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> Corner {
  let uv = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return Corner(vec4f(uv * vec2f(2., -2.) + vec2f(-1., 1.), 0., 1.), uv);
}
@fragment fn half(in: Corner) -> @location(0) vec4f { return textureSampleLevel(source, smoothly, in.uv, 0.); }
@fragment fn soften(in: Corner) -> @location(0) vec4f {
  let step = 1.4 / vec2f(textureDimensions(source));
  var sum = vec4f(0.); var weight = 0.;
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let w = exp(-f32(x * x + y * y) * .35);
    let uv = in.uv + vec2f(f32(x), f32(y)) * step;
    sum += w * textureSampleLevel(source, smoothly, vec2f(fract(uv.x), clamp(uv.y, 0., 1.)), 0.); weight += w;
  } }
  return sum / weight;
}

@group(0) @binding(0) var sky: texture_2d<f32>;
@group(0) @binding(1) var<storage, read_write> light: array<vec4f, 9>;
const PI = 3.14159265;
@compute @workgroup_size(1) fn gather() {
  let size = textureDimensions(sky);
  var sum: array<vec3f, 9>;
  for (var y = 0u; y < size.y; y++) {
    let v = 1. - 2. * (f32(y) + .5) / f32(size.y);
    let height = sign(v) * v * v * .5 * PI;
    let share = (2. * PI / f32(size.x)) * (2. * PI * abs(v) / f32(size.y)) * cos(height); // steradians in one texel
    for (var x = 0u; x < size.x; x++) {
      let turn = ((f32(x) + .5) / f32(size.x) - .5) * 2. * PI;
      let n = vec3f(sin(turn) * cos(height), sin(height), -cos(turn) * cos(height));
      let c = min(textureLoad(sky, vec2u(x, y), 0).rgb, vec3f(24.)) * share;
      sum[0] += c; sum[1] += c * n.y; sum[2] += c * n.z; sum[3] += c * n.x; sum[4] += c * n.x * n.y;
      sum[5] += c * n.y * n.z; sum[6] += c * (3. * n.z * n.z - 1.); sum[7] += c * n.x * n.z; sum[8] += c * (n.x * n.x - n.y * n.y);
    }
  }
  let one = .488603 * .488603 * 2. / 3.; let two = 1.092548 * 1.092548 * .25;
  light[0] = vec4f(sum[0] * .282095 * .282095, 0.);
  light[1] = vec4f(sum[1] * one, 0.); light[2] = vec4f(sum[2] * one, 0.); light[3] = vec4f(sum[3] * one, 0.);
  light[4] = vec4f(sum[4] * two, 0.); light[5] = vec4f(sum[5] * two, 0.);
  light[6] = vec4f(sum[6] * .315392 * .315392 * .25, 0.);
  light[7] = vec4f(sum[7] * two, 0.); light[8] = vec4f(sum[8] * .546274 * .546274 * .25, 0.);
}
