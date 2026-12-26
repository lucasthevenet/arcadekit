// Each picture looks between the pixels at a slightly different place. Blended over time they give more detail than
// was ever drawn at once.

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
  let sum = past.before(vec2f(b.x, a.y)).rgb * weights[0]
    + past.before(vec2f(a.x, b.y)).rgb * weights[1]
    + past.before(b).rgb * weights[2]
    + past.before(vec2f(d.x, b.y)).rgb * weights[3]
    + past.before(vec2f(b.x, d.y)).rgb * weights[4];
  return max(sum / (weights[0] + weights[1] + weights[2] + weights[3] + weights[4]), vec3f(0.));
}

// The sum of the weights a pixel holds, never above 11, and the share of it that a rider takes. The blur needs that
// share to draw smooth outlines, and one picture alone cannot tell it. It is kept in steps, which noise evens out.
struct Memory { age: f32, held: f32 }
fn stored(m: Memory, pixel: vec2f) -> f32 { return m.age + 16. * floor(m.held * 31. + blue(pixel, vec2f(11., 47.))); }
fn recalled(uv: vec2f, shown: vec2f) -> Memory {
  let p = uv * shown - .5; let f = p - floor(p); let g = 1. - f;
  var four = vec4f(0.);
  for (var i = 0; i < 4; i++) {
    four[i] = past.before.pixel(vec2u(clamp(floor(p) + vec2f(f32(i & 1), f32(i >> 1)), vec2f(0.), shown - 1.))).a;
  }
  let held = floor(four / 16.); let weights = vec4f(g.x * g.y, f.x * g.y, g.x * f.y, f.x * f.y);
  return Memory(dot(four - held * 16., weights), dot(held, weights) / 31.);
}

// 1 on a rider whom the shutter leaves sharp.
fn sharp_rider(at: vec2i) -> f32 {
  let whose = seen_in(view.pixel(within(at))).whose;
  if (whose != PLAYER && whose != RIVAL) { return 0.; }
  let long = length(view.moved(uv_at(at)) * view.size) * blur_of(vec2f(0.), whose) * frame.open;
  return 1. - ramp(1., 3., long * 1080. / view.size.y);
}

fn settle(pixel: vec2f, uv: vec2f) -> vec4f {
  let shown = view.size; let spot = (uv + view.shift) * shown; let at = vec2i(floor(spot));

  // The nearest thing around decides where this pixel was, so that outlines move with what they belong to.
  var closest = at; var nearest = 1e10;
  for (var i = 0; i < 5; i++) {
    let p = at + select(vec2i(0), vec2i((i & 1) * 2 - 1, (i >> 1) * 2 - 1), i < 4);
    let d = view.away(uv_at(p));
    if (d < nearest) { nearest = d; closest = p; }
  }
  let shift = view.moved(uv_at(closest)); let was = uv - shift;
  let lost = frame.dt < 0. || any(was < vec2f(0.)) || any(was > vec2f(1.));
  // Ground that comes out from behind a rider finds the rider in the memory of its place, and starts afresh.
  let before = recalled(was, shown); let rider = sharp_rider(closest);
  let age = select(before.age * (1. - ramp(0., .2, before.held - rider)), 0., lost);

  var sum = vec3f(0.); var weight = 0.; var best = 0.; var mean = vec3f(0.); var square = vec3f(0.);
  var low = vec3f(1e3); var high = vec3f(-1e3);
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let p = at + vec2i(x, y); let c = split(squash(paints.lit.pixel(within(p)).rgb));
    let off = vec2f(p) + .5 - spot; let w = exp(-1.9 * dot(off, off));
    sum += c * w; weight += w; best = max(best, w);
    mean += c; square += c * c; low = min(low, c); high = max(high, c);
  } }
  let now = sum / max(weight, 1e-5); let trust = clamp(best, .08, 1.);
  let held = sharp_rider(at);
  if (lost) { return vec4f(join(now), stored(Memory(trust, held), pixel)); }
  mean /= 9.; let spread = sqrt(max(square / 9. - mean * mean, vec3f(0.)));
  low = max(low, mean - 1.2 * spread); high = min(high, mean + 1.2 * spread);

  // Pull a memory that no longer fits back to the edge of what is here now, straight towards the middle.
  let old = split(remember(was, shown)); let middle = (low + high) * .5; let half = (high - low) * .5 + 1e-4;
  let beyond = abs((old - middle) / half); let out = max(beyond.x, max(beyond.y, beyond.z));
  let kept = middle + (old - middle) / max(out, 1.);
  // Every picture counts for as much as its nearest sample is worth here, until the memory is full.
  let most = mix(10., 5., ramp(4., 60., length(shift * shown)));
  // Smoke and specks say in alpha that what they cover moves on its own.
  let fits = paints.lit.pixel(within(at)).a;
  let rate = max(trust / (min(age, most) + trust), .4 * (1. - fits));
  let after = Memory(min(age, most) + trust, mix(before.held, held, rate));
  return vec4f(max(join(mix(kept, now, rate)), vec3f(0.)), stored(after, pixel));
}
