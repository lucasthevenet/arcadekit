// Shows the photograph while it develops: the game's own picture first, the traced paths once there are enough of them.
struct Develop { look: vec4f } // samples, how much of the photograph to show, -, -
@group(0) @binding(0) var<uniform> how: Develop;
@group(0) @binding(1) var sum: texture_2d<f32>;
@group(0) @binding(2) var settled: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;

@fragment
fn fs_main(@builtin(position) pixel: vec4f, @location(0) uv: vec2f) -> @location(0) vec4f {
  let game = textureSampleLevel(settled, linear, uv, 0.0).rgb;
  let photo = textureLoad(sum, vec2i(pixel.xy), 0).rgb / max(how.look.x, 1.0);
  return vec4f(mix(game, photo, how.look.y), 1.0);
}
