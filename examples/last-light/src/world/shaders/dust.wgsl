// What a ride leaves behind. Follows air.wgsl and the colour of the dust. Every sprite is born once and works out for
// itself where it is by now.
@group(3) @binding(0) var behind: texture_depth_2d;

fn corner_of(i: u32) -> vec2f { return vec2f(f32(i & 1u), f32((i >> 1u) & 1u)) * 2. - 1.; }
const NOWHERE = vec4f(0., 0., -1., 1.);
const CLOUDS = 10; // the layer of `materials` that holds clouds of numbers
fn breeze() -> vec3f { return vec3f(frame.wind.x, 0., frame.wind.y) * frame.wind.z; }
// How much of a sprite stands in front of what is drawn there, softly.
fn clearance(at: vec2f, z: f32, depth: f32) -> f32 {
  return clamp((metres(textureLoad(behind, vec2i(at), 0)) - z) / depth, 0., 1.);
}
// Both are laid over the picture as far as alpha says. The colour's alpha also tells the memory of earlier pictures how
// little it fits here, and the motion keeps the blur from dragging smoke along with the road behind it.
struct Paint { @location(0) color: vec4f, @location(1) motion: vec4f }

// ---- smoke and dust
struct Puff {
  @builtin(position) at: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) look: vec4f, // age, seed, opacity, earth
  @location(2) @interpolate(flat) sun: vec4f,  // where the sun stands in the sprite's plane, how much of it arrives, size
  @location(3) z: f32,
  @location(4) @interpolate(flat) light: vec3f,
  @location(5) @interpolate(flat) hop: vec2f,
}
@vertex fn puff(@builtin(vertex_index) i: u32, @location(0) born: vec4f, @location(1) speed: vec4f, @location(2) kind: vec4f) -> Puff {
  var out: Puff; out.at = NOWHERE;
  let age = frame.eye.w - born.w; let t = age / max(speed.w, 1e-3);
  if (t < 0. || t >= 1.) { return out; }
  // Air stops a puff within half a second and then carries it off.
  let still = exp(-3.2 * age); let slow = (1. - still) / 3.2;
  let p = born.xyz + speed.xyz * slow + breeze() * .22 * (age - slow) + vec3f(0., .22 * age, 0.);
  let size = mix(kind.x, kind.y, 1. - (1. - t) * (1. - t) * (1. - t));
  let right = normalize(frame.right.xyz); let up = normalize(frame.up.xyz);
  let seed = fract(kind.z); let turn = seed * 40. + (seed - .5) * 1.6 * age;
  let q = corner_of(i); let spun = vec2f(q.x * cos(turn) - q.y * sin(turn), q.x * sin(turn) + q.y * cos(turn));
  let w = p + (right * spun.x + up * spun.y) * size;
  out.at = frame.clip * vec4f(w, 1.); out.q = q; out.z = out.at.w;
  let drift = speed.xyz * still + breeze() * .22 * (1. - still) + vec3f(0., .22, 0.);
  let was = frame.before * vec4f(p - drift * max(frame.up.w, 0.), 1.);
  if (was.w > .1) { out.hop = moved(frame.steady * vec4f(p, 1.), was); }
  out.look = vec4f(t, seed, kind.w, step(1., kind.z));
  let sun = frame.sun.xyz; let flat_sun = vec2f(dot(sun, right), dot(sun, up));
  var seen = 0.;
  for (var k = 0; k < 4; k++) { seen += beam(p + (right * (f32(k & 1) - .5) + up * (f32(k >> 1u) - .1)) * size) * .25; }
  let x = dot(flat_sun, vec2f(cos(turn), sin(turn))); let y = dot(flat_sun, vec2f(-sin(turn), cos(turn)));
  out.sun = vec4f(x, y, seen, size);
  let toward = dot(normalize(p - frame.eye.xyz), sun);
  out.light = frame.sun_light.rgb * seen * (.07 + .75 * scatter(toward, .6));
  return out;
}
@fragment fn smoke(in: Puff) -> Paint {
  let r = length(in.q); let t = in.look.x; let seed = in.look.y * 7.1;
  let warp = textureSampleLevel(materials, tiled, in.q * .3 + seed, CLOUDS, 3.).ba - .5;
  let place = in.q * .42 + warp * .35 + seed * 1.7;
  let wisps = textureSampleLevel(materials, tiled, place, CLOUDS, 2.).b;
  let sunward = textureSampleLevel(materials, tiled, place + in.sun.xy * .07, CLOUDS, 3.).b;
  // It starts as a ball and is torn into wisps from the rim inwards.
  let ball = ramp(1., .15, r); let torn = ramp(.12 + .5 * t, .62 + .32 * t, wisps + ball * .42);
  let fade = ramp(0., .05, t) * (1. - t) * (1. - t * .4);
  // What drifts through the lens itself must not cover the picture.
  let near = ramp(.5, 1.5 + 3.5 * in.sun.w, in.z) * clearance(in.at.xy, in.z, .06 + in.sun.w * .45);
  let a = clamp(ball * torn * fade * in.look.z * near, 0., 1.);
  let side = .7 + .6 * dot(in.q, in.sun.xy) * ramp(0., .6, r) + (wisps - sunward) * 2.2;
  // Earth in the air is paler than on the ground, or nobody would see it there.
  let own = mix(vec3f(.86, .84, .82), mix(DUST * 2.4, vec3f(.8, .74, .66), .3), in.look.w);
  let color = own * (in.light * max(side, .15) + ambient(vec3f(0., 1., 0.)) * .8);
  return Paint(vec4f(color * a, a), vec4f(in.hop * a, 0., a));
}

// ---- specks: grit thrown up by a glove, and what drifts in the evening air
struct Speck {
  @builtin(position) at: vec4f,
  @location(0) q: vec2f,
  @location(1) @interpolate(flat) light: vec4f,
  @location(2) z: f32,
}
// Draw a point as the line it leaves on the film while the shutter is open, at least a pixel wide and as much dimmer.
fn dash(i: u32, p: vec3f, speed: vec3f, radius: f32, light: vec3f) -> Speck {
  var out: Speck; out.at = NOWHERE;
  let now = frame.clip * vec4f(p, 1.);
  if (now.w < .25) { return out; }
  let steady = frame.steady * vec4f(p, 1.); let was = frame.before * vec4f(p - speed * max(frame.up.w, 0.), 1.);
  if (was.w < .1) { return out; }
  let pixels = frame.size.xy * .5;
  var trail = (steady.xy / steady.w - was.xy / was.w) * pixels * frame.forward.w; let long = length(trail);
  trail *= min(1., .16 * frame.size.y / max(long, 1e-3));
  let real = radius / (now.w * frame.right.w); let wide = max(real, .8);
  let along = select(vec2f(1., 0.), trail / max(length(trail), 1e-3), long > .01); let across = vec2f(-along.y, along.x);
  let q = corner_of(i); let half = length(trail) * .5 + wide;
  let shift = -trail * .5 + along * q.x * half + across * q.y * wide;
  out.at = vec4f((now.xy / now.w + shift / pixels) * now.w, now.zw);
  out.q = q; out.z = now.w;
  let share = min(1., real * real / (wide * wide)) * wide / half;
  out.light = vec4f(light * share, clamp(share * 4., 0., 1.));
  return out;
}
@vertex fn grit(@builtin(vertex_index) i: u32, @location(0) born: vec4f, @location(1) speed: vec4f, @location(2) kind: vec4f) -> Speck {
  var none: Speck; none.at = NOWHERE;
  let age = frame.eye.w - born.w;
  if (age < 0. || age >= speed.w) { return none; }
  let p = born.xyz + speed.xyz * age - vec3f(0., 4.9 * age * age, 0.);
  let toward = dot(normalize(p - frame.eye.xyz), frame.sun.xyz);
  let sun = frame.sun_light.rgb * beam(p) * (.12 + scatter(toward, .6));
  let light = vec3f(.8, .7, .6) * (sun + ambient(vec3f(0., 1., 0.)));
  return dash(i, p, speed.xyz - vec3f(0., 9.8 * age, 0.), kind.x, light * kind.w);
}
const ROOM = vec3f(16., 5., 16.);
@vertex fn mote(@builtin(vertex_index) i: u32, @builtin(instance_index) k: u32) -> Speck {
  let id = f32(k); let h = vec3f(hash21(vec2f(id, 1.)), hash21(vec2f(id, 2.)), hash21(vec2f(id, 3.)));
  let sway = sin(frame.eye.w * (vec3f(.5, .4, .6) + h.yxz) + h.xzy * 9.) * vec3f(1., .6, 1.);
  let speed = breeze() * (.10 + .12 * h.x);
  // The room moves along with the camera, and what leaves it on one side comes back in on the other.
  let middle = frame.eye.xyz + frame.forward.xyz * 7.;
  let p = middle + (fract((h * ROOM + speed * frame.eye.w + sway * .25 - middle) / ROOM) - .5) * ROOM;
  let away = p - frame.eye.xyz; let toward = dot(normalize(away), frame.sun.xyz);
  let glow = ramp(.55, .97, toward) * ramp(8., 5.5, length(away - frame.forward.xyz * 7.)) * ramp(.5, 1.5, length(away));
  if (glow <= 0.) { var none: Speck; none.at = NOWHERE; return none; }
  return dash(i, p, speed, .0016 + .0022 * h.z * h.z, frame.sun_light.rgb * beam(p) * glow * scatter(toward, .72) * 2.6);
}
@fragment fn glint(in: Speck) -> Paint {
  let d = max(1. - in.q.x * in.q.x, 0.) * exp(-2.5 * in.q.y * in.q.y);
  let seen = d * clearance(in.at.xy, in.z, .08);
  // A speck is drawn as a dash already.
  return Paint(vec4f(in.light.rgb * seen, in.light.a * seen), vec4f(0., 0., 0., in.light.a * seen));
}

// ---- rubber on the road
struct Mark { @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) q: vec2f, @location(2) dark: f32 }
@vertex fn mark(@builtin(vertex_index) i: u32, @location(0) a: vec4f, @location(1) b: vec4f, @location(2) how: vec4f) -> Mark {
  let q = corner_of(i); let way = b.xyz - a.xyz; let long = length(way);
  let across = normalize(cross(way + vec3f(1e-5, 0., 0.), vec3f(0., 1., 0.)));
  let end = q.x * .5 + .5; let p = mix(a.xyz, b.xyz, end) + across * q.y * how.y + vec3f(0., .004, 0.);
  var at = frame.clip * vec4f(p, 1.); at.z *= 1.004; // a little nearer than the road it lies on
  return Mark(at, p, vec2f(how.x + long * end, q.y), mix(a.w, b.w, end) * ramp(75., 35., at.w));
}
@fragment fn rubber(in: Mark) -> Paint {
  if (in.dark < .004) { discard; }
  let threads = noise2(vec2f(in.q.x * .9, in.q.y * 3.1 + 7.)) * .6 + noise2(vec2f(in.q.x * 5., in.q.y * 6.)) * .4;
  let worn = noise2(vec2f(in.q.x * 26., in.q.y * 9. + 3.));
  let edge = ramp(1., .55, abs(in.q.y) + (threads - .5) * .35);
  let a = clamp(in.dark * edge * mix(.62, 1., ramp(.2, .65, threads)) * mix(.8, 1., worn), 0., 1.) * .94;
  let eye = normalize(frame.eye.xyz - in.p); let up = vec3f(0., 1., 0.);
  // Seen this flat, every surface mirrors the sky. Leave that out, or the rubber would be as bright as the road.
  let sun = frame.sun_light.rgb * beam(in.p + up * .1);
  let shine = sun * gloss(up, eye, frame.sun.xyz, .4, .03) * .1;
  let color = haze(vec3f(.014) * (ambient(up) + sun * frame.sun.y) + shine, in.p);
  return Paint(vec4f(color * a, a), vec4f(0.));
}
