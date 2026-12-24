// What is out of focus, at half size. Alpha says how much of it the lens should show.
struct Optics { lens: vec4f, size: vec4f } // focus, blur of the far sky, most blur; then width, height
@group(0) @binding(0) var<uniform> optics: Optics;
@group(0) @binding(1) var picture: texture_2d<f32>;
@group(0) @binding(2) var traced: texture_2d<f32>;
@group(0) @binding(3) var linear: sampler;

/** Radius of the disc that a point spreads into, in pixels of the whole picture. */
fn disc(away: f32) -> f32 { return min(abs(1.0 - optics.lens.x / max(away, 0.05)) * optics.lens.y, optics.lens.z); }

@fragment
fn fs_main(@builtin(position) pixel: vec4f, @location(0) uv: vec2f) -> @location(0) vec4f {
  let texel = 1.0 / optics.size.xy;
  let depth = textureSampleLevel(traced, linear, uv, 0.0).a; let own = disc(depth);
  let spin = fract(52.9829189 * fract(dot(pixel.xy, vec2f(0.06711056, 0.00583715)))) * 6.2831853;
  var sum = min(textureSampleLevel(picture, linear, uv, 0.0).rgb, vec3f(30.0)); var weight = 1.0; var near = 0.0;
  for (var i = 1; i <= 26; i++) {
    let r = sqrt(f32(i) / 26.0) * optics.lens.z; let a = f32(i) * 2.39996323 + spin;
    let at = uv + vec2f(cos(a), sin(a)) * r * texel;
    let away = textureSampleLevel(traced, linear, at, 0.0).a;
    // Something behind this point cannot spread over it further than this point itself is blurred.
    let theirs = select(disc(away), min(disc(away), own * 1.5), away > depth);
    let w = smoothstep(r - 1.0, r + 0.5, theirs);
    let c = min(textureSampleLevel(picture, linear, at, 0.0).rgb, vec3f(30.0));
    sum += c * w * (1.0 + 0.25 * min(max(c.r, max(c.g, c.b)), 6.0)) ; weight += w * (1.0 + 0.25 * min(max(c.r, max(c.g, c.b)), 6.0));
    near += w * f32(away < optics.lens.x && away < depth - 0.1);
  }
  return vec4f(sum / weight, clamp(max(smoothstep(0.7, 2.4, own), near / 9.0), 0.0, 1.0));
}
