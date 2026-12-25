// Each picture looks between the pixels at a slightly different place. Blended over time they give more detail than
// was ever drawn at once, and at the size of the screen, however few pixels were drawn.
@group(1) @binding(0) var color: texture_2d<f32>;
@group(1) @binding(1) var motion: texture_2d<f32>;
@group(1) @binding(2) var depths: texture_depth_2d;
@group(1) @binding(3) var past: texture_2d<f32>; // a: what `Memory` holds in one number

// Brightness apart from tint, so a clip box fits the colours tightly.
fn split(c: vec3f) -> vec3f { return vec3f(dot(c, vec3f(.25, .5, .25)), c.r - c.b, c.g - (c.r + c.b) * .5); }
fn join(c: vec3f) -> vec3f { let rest = c.x - c.z * .5; return vec3f(rest + c.y * .5, c.x + c.z * .5, rest - c.y * .5); }

// A Catmull-Rom filter out of five smooth reads. A plain one would soften the picture a little more every time.
fn remember(uv: vec2f, size: vec2f) -> vec3f {
  let p = uv * size; let c = floor(p - .5) + .5; let f = p - c;
  let w0 = f * (f * (1. - .5 * f) - .5); let w3 = f * f * (.5 * f - .5);
  let w2 = f * (.5 + f * (2. - 1.5 * f)); let inner = 1. - w0 - w3;
  let a = (c - 1.) / size; let b = (c + w2 / inner) / size; let d = (c + 2.) / size;
  let weights = array<f32, 5>(inner.x * w0.y, w0.x * inner.y, inner.x * inner.y, w3.x * inner.y, inner.x * w3.y);
  let sum = textureSampleLevel(past, clamped, vec2f(b.x, a.y), 0.).rgb * weights[0]
    + textureSampleLevel(past, clamped, vec2f(a.x, b.y), 0.).rgb * weights[1]
    + textureSampleLevel(past, clamped, b, 0.).rgb * weights[2]
    + textureSampleLevel(past, clamped, vec2f(d.x, b.y), 0.).rgb * weights[3]
    + textureSampleLevel(past, clamped, vec2f(b.x, d.y), 0.).rgb * weights[4];
  return max(sum / (weights[0] + weights[1] + weights[2] + weights[3] + weights[4]), vec3f(0.));
}

// The sum of the weights a pixel holds, never above 11, and the share of it that a rider takes. The blur needs that
// share to draw smooth outlines, and one picture alone cannot tell it. It is kept in steps, which noise evens out.
struct Memory { age: f32, held: f32 }
fn stored(m: Memory, pixel: vec2f) -> f32 { return m.age + 16. * floor(m.held * 31. + blue(pixel, vec2f(11., 47.))); }
fn recalled(uv: vec2f, shown: vec2f) -> Memory {
  let p = uv * shown - .5; let f = p - floor(p); let g = 1. - f;
  let four = textureGather(3, past, clamped, (floor(p) + 1.) / shown); let held = floor(four / 16.);
  let weights = vec4f(g.x * f.y, f.x * f.y, f.x * g.y, g.x * g.y);
  return Memory(dot(four - held * 16., weights), dot(held, weights) / 31.);
}

// 1 on a rider whom the shutter leaves sharp.
fn sharp_rider(at: vec2i) -> f32 {
  let m = textureLoad(motion, at, 0).xyz; let long = length(m.xy * frame.size.xy * m.z) * frame.forward.w;
  return select(0., 1. - ramp(1., 3., long * 1080. / frame.size.y), m.z < .25);
}

@fragment fn settle(in: Corner) -> @location(0) vec4f {
  let shown = vec2f(textureDimensions(past)); let finer = shown.y * frame.size.w;
  let spot = (in.uv + wobble()) * frame.size.xy; let at = vec2i(floor(spot));

  // The nearest thing around decides where this pixel was, so that outlines move with what they belong to.
  var closest = at; var nearest = -1.;
  for (var i = 0; i < 5; i++) {
    let p = within(at + select(vec2i(0), vec2i((i & 1) * 2 - 1, (i >> 1) * 2 - 1), i < 4));
    let d = textureLoad(depths, p, 0);
    if (d > nearest) { nearest = d; closest = p; }
  }
  let shift = textureLoad(motion, closest, 0).xy; let was = in.uv - shift;
  let lost = frame.up.w < 0. || any(was < vec2f(0.)) || any(was > vec2f(1.));
  // Ground that comes out from behind a rider finds the rider in the memory of its place, and starts afresh.
  let before = recalled(was, shown); let rider = sharp_rider(closest);
  let age = select(before.age * (1. - ramp(0., .2, before.held - rider)), 0., lost);

  // A short memory needs a wide filter over the new picture, a long one allows a narrow one.
  let narrow = 1.9 * mix(1., finer * finer, ramp(1., 6., age));
  var sum = vec3f(0.); var weight = 0.; var best = 0.; var mean = vec3f(0.); var square = vec3f(0.);
  var low = vec3f(1e3); var high = vec3f(-1e3);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let p = at + vec2i(x, y); let c = split(squash(textureLoad(color, within(p), 0).rgb));
    let off = vec2f(p) + .5 - spot; let w = exp(-narrow * dot(off, off));
    sum += c * w; weight += w; best = max(best, w);
    mean += c; square += c * c; low = min(low, c); high = max(high, c);
  } }
  let now = sum / max(weight, 1e-5); let trust = clamp(best, .08, 1.);
  let held = sharp_rider(within(at));
  if (lost) { return vec4f(join(now), stored(Memory(trust, held), in.at.xy)); }
  mean /= 9.; let spread = sqrt(max(square / 9. - mean * mean, vec3f(0.)));
  low = max(low, mean - 1.2 * spread); high = min(high, mean + 1.2 * spread);

  // Pull a memory that no longer fits back to the edge of what is here now, straight towards the middle.
  let old = split(remember(was, shown)); let middle = (low + high) * .5; let half = (high - low) * .5 + 1e-4;
  let beyond = abs((old - middle) / half); let out = max(beyond.x, max(beyond.y, beyond.z));
  let kept = middle + (old - middle) / max(out, 1.);
  // Every picture counts for as much as its nearest sample is worth here, until the memory is full.
  let most = mix(10., 5., ramp(4., 60., length(shift * shown)));
  // Smoke and specks say in alpha that what they cover moves on its own.
  let fits = textureLoad(color, within(at), 0).a;
  let rate = max(trust / (min(age, most) + trust), .4 * (1. - fits));
  let after = Memory(min(age, most) + trust, mix(before.held, held, rate));
  return vec4f(max(join(mix(kept, now, rate)), vec3f(0.)), stored(after, in.at.xy));
}
