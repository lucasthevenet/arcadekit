#include "math.wgsl"
#include "sky.wgsl"
struct Blur { spread: vec4f } // cosine power, samples
@group(0) @binding(0) var<uniform> blur: Blur;
@group(0) @binding(1) var skyMap: texture_2d<f32>;
@group(0) @binding(2) var linear: sampler;
@fragment
fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let frame = basis(skyRay(uv));
  let count = i32(blur.spread.y);
  var sum = vec3f(0.0);
  for (var i = 0; i < count; i++) {
    let u = (f32(i) + 0.5) / f32(count); let a = f32(i) * 2.39996323;
    let c = pow(1.0 - u, 1.0 / (blur.spread.x + 1.0)); let s = sqrt(1.0 - c * c);
    var d = frame * vec3f(cos(a) * s, sin(a) * s, c);
    // Below the horizon is the lake: a darker sky, upside down.
    let under = select(1.0, 0.35, d.y < 0.0); d.y = max(abs(d.y), 0.004);
    sum += min(textureSampleLevel(skyMap, linear, skyAt(d), 0.0).rgb, vec3f(12.0)) * under;
  }
  return vec4f(sum / f32(count), 1.0);
}
