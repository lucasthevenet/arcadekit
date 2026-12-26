// What a ride leaves behind. Follows air.wgsl, surfaces.wgsl and the colour of the dust. Every sprite is born once and
// works out for itself where it is by now.
fn breeze() -> vec3f { return vec3f(frame.wind.x, 0., frame.wind.y) * frame.wind.z; }
fn forward() -> vec3f { return cross(frame.up, frame.right); }

// ---- smoke and dust
struct Puff {
  p: vec3f,
  look: vec4f, // age, seed, opacity, earth
  sun: vec4f,  // where the sun stands in the sprite's plane, how much of it arrives, size
  light: vec3f
}
fn puff(q: vec2f, at: vec3f, born: f32, speed: vec3f, life: f32, sizes: vec2f, kind: f32, opacity: f32) -> Puff {
  let age = frame.clock - born; let t = age / max(life, 1e-3);
  if (t < 0. || t >= 1.) { return Puff(at, vec4f(1., 0., 0., 0.), vec4f(0.), vec3f(0.)); }
  // Air stops a puff within half a second and then carries it off.
  let slow = (1. - exp(-3.2 * age)) / 3.2;
  let p = at + speed * slow + breeze() * .22 * (age - slow) + vec3f(0., .22 * age, 0.);
  let size = mix(sizes.x, sizes.y, 1. - (1. - t) * (1. - t) * (1. - t));
  let right = frame.right; let up = frame.up;
  let seed = fract(kind); let turn = seed * 40. + (seed - .5) * 1.6 * age;
  let spun = vec2f(q.x * cos(turn) - q.y * sin(turn), q.x * sin(turn) + q.y * cos(turn));
  let flat_sun = vec2f(dot(frame.sun, right), dot(frame.sun, up)); var seen = 0.;
  for (var k = 0; k < 4; k++) { seen += beam(p + (right * (f32(k & 1) - .5) + up * (f32(k >> 1u) - .1)) * size) * .25; }
  let x = dot(flat_sun, vec2f(cos(turn), sin(turn))); let y = dot(flat_sun, vec2f(-sin(turn), cos(turn)));
  let toward = dot(normalize(p - frame.eye), frame.sun);
  return Puff(p + (right * spun.x + up * spun.y) * size, vec4f(t, seed, opacity, step(1., kind)), vec4f(x, y, seen, size),
    frame.sun_light.rgb * seen * (.07 + .75 * scatter(toward, .6)));
}
// `away` is how far the camera is, and `behind` how far what is drawn there already.
fn smoke(q: vec2f, away: f32, behind: f32, look: vec4f, sun: vec4f, light: vec3f) -> vec4f {
  let dx = dpdx(q); let dy = dpdy(q); let r = length(q); let t = look.x; let seed = look.y * 7.1;
  let warp = cloudy(q * .3 + seed, dx * .3, dy * .3, 3.).ba - .5;
  let place = q * .42 + warp * .35 + seed * 1.7; let px = dx * .42; let py = dy * .42;
  let wisps = cloudy(place, px, py, 2.).b; let sunward = cloudy(place + sun.xy * .07, px, py, 3.).b;
  // It starts as a ball and is torn into wisps from the rim inwards.
  let ball = ramp(1., .15, r); let torn = ramp(.12 + .5 * t, .62 + .32 * t, wisps + ball * .42);
  let fade = ramp(0., .05, t) * (1. - t) * (1. - t * .4);
  // What drifts through the lens itself must not cover the picture.
  let near = ramp(.5, 1.5 + 3.5 * sun.w, away) * clamp((behind - away) / (.06 + sun.w * .45), 0., 1.);
  let side = .7 + .6 * dot(q, sun.xy) * ramp(0., .6, r) + (wisps - sunward) * 2.2;
  // Earth in the air is paler than on the ground, or nobody would see it there.
  let own = mix(vec3f(.86, .84, .82), mix(DUST * 2.4, vec3f(.8, .74, .66), .3), look.w);
  return vec4f(own * (light * max(side, .15) + ambient(vec3f(0., 1., 0.)) * .8), clamp(ball * torn * fade * look.z * near, 0., 1.));
}

// ---- specks: grit thrown up by a glove, and what drifts in the evening air
// `light.a` says how much of the picture behind it a speck covers, so that the memory of earlier pictures gives way.
struct Speck { p: vec3f, light: vec4f }
// Draw a point as the line it leaves on the film while the shutter is open, at least a pixel wide and as much dimmer.
fn dash(q: vec2f, p: vec3f, speed: vec3f, radius: f32, light: vec3f) -> Speck {
  let none = Speck(p, vec4f(0.)); let ray = p - frame.eye; let z = dot(ray, forward());
  if (z < .25) { return none; }
  let was = frame.was * vec4f(p - speed * max(frame.dt, 0.), 1.);
  if (was.w < .1) { return none; }
  let pixels = view.size * .5; let grain = z * dot_wide();
  var trail = (vec2f(dot(ray, frame.right), dot(ray, frame.up)) / (z * frame.spread) - was.xy / was.w) * pixels * frame.open;
  trail *= min(1., .16 * view.size.y / max(length(trail), 1e-3)); let long = length(trail);
  let real = radius / grain; let wide = max(real, .8);
  let along = select(vec2f(1., 0.), trail / max(long, 1e-3), long > .01); let across = vec2f(-along.y, along.x);
  let half = long * .5 + wide; let shift = (-trail * .5 + along * q.x * half + across * q.y * wide) * grain;
  let share = min(1., real * real / (wide * wide)) * wide / half;
  return Speck(p + frame.right * shift.x + frame.up * shift.y, vec4f(light, share));
}
fn grit(q: vec2f, at: vec3f, born: f32, speed: vec3f, life: f32, radius: f32, bright: f32) -> Speck {
  let age = frame.clock - born;
  if (age < 0. || age >= life) { return Speck(at, vec4f(0.)); }
  let p = at + speed * age - vec3f(0., 4.9 * age * age, 0.);
  let toward = dot(normalize(p - frame.eye), frame.sun);
  let sun = frame.sun_light.rgb * beam(p) * (.12 + scatter(toward, .6));
  let light = vec3f(.8, .7, .6) * (sun + ambient(vec3f(0., 1., 0.)));
  return dash(q, p, speed - vec3f(0., 9.8 * age, 0.), radius, light * bright);
}
const ROOM = vec3f(16., 5., 16.);
fn mote(q: vec2f, id: f32) -> Speck {
  let h = vec3f(hash21(vec2f(id, 1.)), hash21(vec2f(id, 2.)), hash21(vec2f(id, 3.)));
  let sway = sin(frame.clock * (vec3f(.5, .4, .6) + h.yxz) + h.xzy * 9.) * vec3f(1., .6, 1.);
  let speed = breeze() * (.10 + .12 * h.x);
  // The room moves along with the camera, and what leaves it on one side comes back in on the other.
  let middle = frame.eye + forward() * 7.;
  let p = middle + (fract((h * ROOM + speed * frame.clock + sway * .25 - middle) / ROOM) - .5) * ROOM;
  let away = p - frame.eye; let toward = dot(normalize(away), frame.sun);
  let glow = ramp(.55, .97, toward) * ramp(8., 5.5, length(p - middle)) * ramp(.5, 1.5, length(away));
  if (glow <= 0.) { return Speck(p, vec4f(0.)); }
  let light = frame.sun_light.rgb * beam(p) * scatter(toward, .72) * 2.6;
  var out = dash(q, p, speed, .0016 + .0022 * h.z * h.z, light); out.light.a *= glow; return out;
}
// `room` is how far it is in front of what is drawn there already.
fn glint(q: vec2f, room: f32, light: vec4f) -> vec4f {
  let seen = max(1. - q.x * q.x, 0.) * exp(-2.5 * q.y * q.y) * clamp(room / .08, 0., 1.) * light.a;
  let cover = min(seen * 2., .5); return vec4f(light.rgb * seen / max(cover, 1e-4), cover);
}

// ---- rubber on the road
struct Mark { p: vec3f, along: f32, dark: f32 }
fn mark(q: vec2f, a: vec4f, b: vec4f, travel: f32, wide: f32) -> Mark {
  let way = b.xyz - a.xyz; let across = normalize(cross(way + vec3f(1e-5, 0., 0.), vec3f(0., 1., 0.)));
  let end = q.x * .5 + .5; let p = mix(a.xyz, b.xyz, end) + across * q.y * wide + vec3f(0., .004, 0.);
  return Mark(p, travel + length(way) * end, mix(a.w, b.w, end) * ramp(75., 35., dot(p - frame.eye, forward())));
}
fn rubber(p: vec3f, q: vec2f, dark: f32) -> vec4f {
  let threads = noise2(vec2f(q.x * .9, q.y * 3.1 + 7.)) * .6 + noise2(vec2f(q.x * 5., q.y * 6.)) * .4;
  let worn = noise2(vec2f(q.x * 26., q.y * 9. + 3.));
  let edge = ramp(1., .55, abs(q.y) + (threads - .5) * .35);
  let a = clamp(dark * edge * mix(.62, 1., ramp(.2, .65, threads)) * mix(.8, 1., worn), 0., 1.) * .94;
  let eye = normalize(frame.eye - p); let up = vec3f(0., 1., 0.);
  // Seen this flat, every surface mirrors the sky. Leave that out, or the rubber would be as bright as the road.
  let sun = frame.sun_light.rgb * beam(p + up * .1); let shine = sun * gloss(up, eye, frame.sun, .4, .03) * .1;
  return vec4f(haze(vec3f(.014) * (ambient(up) + sun * frame.sun.y) + shine, p), a);
}
