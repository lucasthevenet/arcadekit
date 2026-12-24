// Temporal antialiasing that also upscales: a few traced pixels per frame settle into a sharp picture.
struct Resolve { size: vec4f, jitter: vec4f } // render width, height, output width, height; jitter xy, reset, -
@group(0) @binding(0) var<uniform> how: Resolve;
@group(0) @binding(1) var traced: texture_2d<f32>;
@group(0) @binding(2) var motion: texture_2d<f32>;
@group(0) @binding(3) var history: texture_2d<f32>;
@group(0) @binding(4) var linear: sampler;

fn squash(c: vec3f) -> vec3f { return c / (1.0 + max(c.r, max(c.g, c.b))); }
fn expand(c: vec3f) -> vec3f { return c / max(1.0 - max(c.r, max(c.g, c.b)), 1e-3); }
fn toY(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25))); }
fn fromY(c: vec3f) -> vec3f { let t = c.x - c.z; return vec3f(t + c.y, c.x + c.z, t - c.y); }

fn past(uv: vec2f) -> vec3f {
  // Catmull-Rom in five taps, so repeated resampling does not blur.
  let size = how.size.zw; let at = uv * size; let centre = floor(at - 0.5) + 0.5; let f = at - centre;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let a = (centre - 1.0) / size; let b = (centre + w2 / w12) / size; let c = (centre + 2.0) / size;
  var sum = textureSampleLevel(history, linear, vec2f(b.x, a.y), 0.0).rgb * w12.x * w0.y;
  sum += textureSampleLevel(history, linear, vec2f(a.x, b.y), 0.0).rgb * w0.x * w12.y;
  sum += textureSampleLevel(history, linear, b, 0.0).rgb * w12.x * w12.y;
  sum += textureSampleLevel(history, linear, vec2f(c.x, b.y), 0.0).rgb * w3.x * w12.y;
  sum += textureSampleLevel(history, linear, vec2f(b.x, c.y), 0.0).rgb * w12.x * w3.y;
  let total = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(sum / total, vec3f(0.0));
}

@fragment
fn fs_main(@builtin(position) pixel: vec4f) -> @location(0) vec4f {
  let uv = pixel.xy / how.size.zw;
  let at = uv * how.size.xy - how.jitter.xy; // where this output pixel falls among the jittered samples
  let base = vec2i(floor(at)); let top = vec2i(how.size.xy) - 1;
  var sum = vec3f(0.0); var weight = 0.0; var m1 = vec3f(0.0); var m2 = vec3f(0.0); var near = 1e9; var nearAt = base; var depth = 0.0;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let q = clamp(base + vec2i(x, y), vec2i(0), top);
    let s = textureLoad(traced, q, 0);
    let c = toY(squash(s.rgb));
    let d = vec2f(q) + 0.5 - at;
    let w = exp(-2.6 * dot(d, d));
    sum += c * w; weight += w; m1 += c; m2 += c * c; depth += s.a * w;
    if (s.a < near) { near = s.a; nearAt = q; }
  } }
  let now = sum / weight; let mean = m1 / 9.0; let spread = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  let shift = textureLoad(motion, nearAt, 0).xy;
  let then = uv + shift;
  let lost = how.jitter.z > 0.5 || any(then < vec2f(0.0)) || any(then > vec2f(1.0));
  let speed = length(shift * how.size.zw);
  var old = toY(squash(past(then)));
  let wide = mix(1.6, 0.9, clamp(speed / 24.0, 0.0, 1.0));
  // Clip towards the mean instead of clamping per channel, which would shift hues.
  let away = old - mean; let unit = abs(away / max(spread * wide, vec3f(1e-4)));
  let over = max(unit.x, max(unit.y, unit.z));
  if (over > 1.0) { old = mean + away / over; }
  let sure = clamp(weight, 0.0, 1.0);
  let blend = select(mix(0.05, 0.16, clamp(speed / 30.0, 0.0, 1.0)) * mix(0.5, 1.0, sure), 1.0, lost);
  return vec4f(max(expand(fromY(mix(old, now, blend))), vec3f(0.0)), depth / weight);
}
