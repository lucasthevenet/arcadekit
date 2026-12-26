// The sky of an evening without its clouds. bake.ts paints with it, and so does everything that draws the world.
const PI = 3.14159265;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(.2126, .7152, .0722)); }
fn ramp(a: f32, b: f32, x: f32) -> f32 { let t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }

// Radiance from a direction, without clouds and the disc of the sun. The bake, the haze and the background all ask this.
fn heaven(way: vec3f) -> vec3f {
  let height = max(way.y, 0.);
  let level = normalize(way.xz + vec2f(1e-5, 0.));
  let facing = dot(level, normalize(frame.sun.xz)) * .5 + .5; let sunward = facing * facing;
  // Three layers of air that melt into each other: a warm band on the horizon, a pale middle, and the blue above.
  let band = mix(frame.horizon.rgb * vec3f(1.12, .98, .86), pale(frame.glow.rgb, 1.25) * .95, sunward * sunward);
  let middle = mix(frame.zenith.rgb * 1.9, band, .34);
  let above = frame.zenith.rgb * mix(1.35, .7, height);
  let sky = above + (middle - above) * exp(-height * 5.) + (band - middle) * exp(-height * 14.);
  // Light that dust throws forward: a wide veil that is paler than the sun, and a tight one that is almost white.
  let off = 1. - dot(way, frame.sun); let near = 1. / (1. + 150. * off);
  return sky + pale(frame.glow.rgb, .6) * .5 * exp(-off * 9.) + pale(frame.glow.rgb, .35) * 3.2 * near * sqrt(near);
}
// The same brightness with less of its colour, or more.
fn pale(c: vec3f, keep: f32) -> vec3f { return mix(vec3f(luma(c)), c, keep); }
fn sky_uv(way: vec3f) -> vec2f {
  // Rows crowd at the horizon, where the picture changes most.
  let height = asin(clamp(way.y, -1., 1.)) / (.5 * PI);
  return vec2f(atan2(way.x, -way.z) / (2. * PI) + .5, .5 - .5 * sign(height) * sqrt(abs(height)));
}
fn sky_way(uv: vec2f) -> vec3f {
  let v = 1. - 2. * uv.y;
  let height = sign(v) * v * v * .5 * PI;
  let turn = (uv.x - .5) * 2. * PI;
  return vec3f(sin(turn) * cos(height), sin(height), -cos(turn) * cos(height));
}
