// Grass in the colours of the theme. Each copy is a tuft of curved blades that leave one root, worked out from the number
// of the vertex.
struct Tuft { root: vec3f, tall: f32, turn: f32, thick: u32, look: u32, slope: u32 }
@group(1) @binding(0) var<storage, read> tufts: array<Tuft>;

struct Blade { p: vec3f, was: vec3f, n: vec3f, height: f32, luck: f32, stalk: f32, lain: f32 }
struct Point {
  @builtin(position) at: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) color: vec3f,
  @location(3) light: vec2f, // share of the sun, share of the sky
  @location(4) now: vec4f,
  @location(5) was: vec4f
}

// The air behind something that rushes past pulls the grass along, and shakes it. `body.w` is its speed.
fn wake(root: vec2f, body: vec4f, way: vec3f, late: f32, wide: f32, trail: f32, seconds: f32) -> vec2f {
  let speed = body.w; if (speed < 3.) { return vec2f(0.); }
  let q = root - body.xz + way.xz * speed * late; let level = normalize(way.xz); let across = vec2f(-level.y, level.x);
  let along = dot(q, level); let aside = dot(q, across);
  if (along > 2. || along < -4. * trail || abs(aside) > 3. * wide) { return vec2f(0.); }
  let near = (1. - ramp(-1., 2., along)) * exp(min(along, 0.) / trail) * exp(-aside * aside / (wide * wide));
  let strength = min(speed / 24., 1.4) * near;
  let shake = sin(seconds * 29. + dot(root, vec2f(3.1, 4.7)));
  return (level * (.95 + .3 * shake) + across * sign(aside) * (.5 + .25 * shake)) * strength;
}
// How far the tips lean at a time, as a share of their length. `late` is how long ago the riders are asked for.
fn lean_of(root: vec2f, seconds: f32, late: f32, away: f32) -> vec2f {
  let wind = frame.wind.xy; let ride = root - wind * frame.wind.z * seconds;
  let gust = ramp(.32, .78, noise2(ride * .085) * .7 + noise2(ride * .27 + 9.) * .3);
  let veer = (noise2(ride * .19 + 40.) - .5) * .3;
  var push = wind * (.1 + (.42 + .16 * frame.wind.w) * gust) + vec2f(-wind.y, wind.x) * veer;
  if (away < 60.) {
    push += wake(root, frame.player, frame.player_way.xyz, late, 2.4, 4., seconds);
    push += wake(root, frame.rival, frame.rival_way.xyz, late, 2.4, 4., seconds);
    for (var i = 0; i < 4; i++) {
      let car = frame.cars[i];
      if (car.at.w > 0.) { push += wake(root, vec4f(car.at.xyz, car.way.w), car.way.xyz, late, 3.4, 6., seconds) * 1.2; }
    }
  }
  return push;
}
// What stands right before the camera, or between it and a rider at the edge of the road, is short.
fn cleared(root: vec3f, away: f32) -> f32 {
  let line = frame.player.xz - frame.eye.xz; let long = length(line); let q = root.xz - frame.eye.xz;
  let along = dot(q, line) / max(long, .1); let aside = length(q - line * (along / max(long, .1)));
  let hides = ramp(.9, .35, aside) * step(0., along) * ramp(.2, .9, long - along) * ramp(7., 5., long);
  return mix(.22, 1., ramp(.6, 2.4, away)) * (1. - .75 * hides * (1. - frame.down.w));
}
// Which way a tuft lies, and how flat: under a body and behind it, and wherever it would hide him.
fn laid(tuft: Tuft) -> vec2f {
  let press = unpack4x8snorm(tuft.thick).zw; let sight = sight(tuft.root.xz);
  let bow = sight.minds * clamp(1. - (sight.high - tuft.root.y) / (1.35 * tuft.tall + 1e-3), 0., 1.);
  let flat = max(length(press), bow);
  if (flat < .01) { return vec2f(0.); }
  return normalize(press * length(press) + sight.aside * bow * bow + 1e-4) * flat;
}
fn blade(tuft: Tuft, vertex: u32, segments: u32, least: f32, full: f32, fewest: f32, start: f32, end: f32) -> Blade {
  let each = segments * 2u + 1u; let number = vertex / each; let corner = vertex % each;
  let luck = hash22(vec2f(f32(number) + 1.7, tuft.turn * 91.7)); let more = hash22(luck * 517.3 + 3.1);
  let away = distance(tuft.root, frame.eye.xyz);
  // Blades that the next level leaves out sink away before it takes over.
  let left = mix(full, fewest, clamp((away - start) / (end - start), 0., 1.));
  let turn = tuft.turn + f32(number) * 2.39996; let way = vec2f(cos(turn), sin(turn));
  // One blade in five is a stalk that carries seeds above all the others.
  let stalk = step(.8, more.y);
  // Leaves that lie flat hide nothing, so they keep their length. A stalk could still reach across the lens.
  let press = laid(tuft); let lain = length(press) * mix(.88, 1., more.x);
  let grown = clamp(left - f32(number) + 1., 0., 1.) * mix(cleared(tuft.root, away), 1., length(press) * (1. - stalk));
  let long = tuft.tall * mix(.5 + .6 * luck.x, 1.2 + .35 * luck.x, stalk) * grown;
  let t = f32(corner / 2u) / f32(segments);
  let height = select(1. - (1. - t) * (1. - t) * .8 - .2 * (1. - t), 1., corner == each - 1u);

  let up = unpack2x16snorm(tuft.slope) * 2.; let root = tuft.root + vec3f(way.x, 0., way.y) * (.02 + .13 * luck.y) - vec3f(0., .04, 0.);
  // Those at the rim of a bunch lean out of it.
  let off = unpack4x8unorm(tuft.look).zw * 2. - 1.;
  let reach = way * (.12 + .7 * more.x * more.x) * mix(1., .55, stalk) + up * .15 + off * .34;
  let soft = .75 + .5 * more.y; let beat = 7. + 4. * luck.x;
  let seconds = frame.eye.w; let gone = max(frame.up.w, 0.);
  let now = reach + lean_of(tuft.root.xz, seconds, 0., away) * soft + way * sin(seconds * beat + turn * 3.) * .035;
  let then = reach + lean_of(tuft.root.xz, seconds - gone, gone, away) * soft
    + way * sin((seconds - gone) * beat + turn * 3.) * .035;
  let curve = height * height;
  let stand = height * mix(1., sqrt(1. - min(dot(now, now), .88)), height);
  let stood = height * mix(1., sqrt(1. - min(dot(then, then), .88)), height);
  // Pressed grass lies along the land, no two blades quite alike.
  let down = normalize(press + way * .45 * length(press) + vec2f(0., 1e-5));
  let lies = vec3f(down.x, .03 + .1 * luck.x - dot(up, down), down.y);
  let p = root + mix(vec3f(now.x * curve, stand, now.y * curve), lies * height, lain) * long;
  let was = root + mix(vec3f(then.x * curve, stood, then.y * curve), lies * height, lain) * long;

  let along = normalize(mix(vec3f(now.x * 2. * height, 1., now.y * 2. * height), lies, lain)); let eye = normalize(frame.eye.xyz - p);
  let own = vec3f(-way.y, 0., way.x); let facing = normalize(cross(along, eye));
  let side = normalize(mix(own * select(-1., 1., dot(own, facing) > 0.), facing, .55));
  let head = f32(segments > 2u && height > .8 && height < 1.);
  let slim = mix(1. - height * height * .85, mix(.4, 1.9, head), stalk);
  let half = max(.0028 * (.7 + .7 * luck.y) * unpack2x16unorm(tuft.thick).x * 2.5 * slim * (1. + .7 * lain), least * select(1., .4, height > .99)) * f32(grown > 0.);
  let edge = select(f32(corner % 2u) * 2. - 1., 0., corner == each - 1u);
  let flat = normalize(cross(side, along));
  let n = normalize(flat * select(-1., 1., dot(flat, eye) > 0.) + side * edge * .7);
  return Blade(p + side * edge * half, was + side * edge * half, n, height, luck.y, stalk, lain);
}

fn glimpse(p: vec3f, luck: f32) -> f32 {
  let wide_at = (frame.sun_wide * vec4f(p, 1.)).xyz;
  if (!in_map(wide_at, .02)) { return still_shade(p, luck * 6.); }
  var seen = textureSampleCompareLevel(world_maps, comparing, to_uv(wide_at), 1, wide_at.z - .0006);
  let near_at = (frame.sun_near * vec4f(p, 1.)).xyz;
  if (in_map(near_at, .02)) { seen = min(seen, textureSampleCompareLevel(world_maps, comparing, to_uv(near_at), 0, near_at.z - .0004)); }
  let body_at = (frame.sun_body * vec4f(p, 1.)).xyz;
  if (in_map(body_at, .02)) { seen = min(seen, textureSampleCompareLevel(body_map, comparing, to_uv(body_at), body_at.z - .001)); }
  return seen;
}
fn point(tuft: Tuft, b: Blade) -> Point {
  let away = distance(b.p, frame.eye.xyz);
  let look = unpack4x8unorm(tuft.look); let green = look.x; let bunch = look.y; let off = look.zw * 2. - 1.;
  let pick = noise2(tuft.root.xz * .23) * .4 + bunch * .6 + (b.luck - .5) * .45;
  let straw = mix(mix(STRAW_DARK, STRAW_LIGHT, ramp(.2, .8, pick)), HUSK, ramp(.27, .15, bunch) * .85);
  let pale = mix(straw, mix(TIP, SEEDS, b.stalk), ramp(.55, 1., b.height) * .8 * ramp(.1, .3, bunch));
  let base = mix(FOOT, FOOT_GREEN, green);
  let sap = mix(vec3f(1.), SAP, green * .6 * (1. - b.height));
  let color = mix(base, pale, ramp(-.05, .7, b.height)) * sap * mix(.78, 1.12, fract(bunch * 7.3));
  // The meadow hides the feet of its blades from the sun and from the sky, and each bunch its far side from the sun.
  let deep = mix(mix(.14, 1., ramp(.0, .8, b.height)), .8, b.lain);
  let sunward = dot(off, normalize(frame.sun.xz)); let path = sqrt(max(0., 1. - dot(off, off) + sunward * sunward)) - sunward;
  let own = exp(-1.7 * path * (1. - .85 * ramp(.3, 1., b.height)) * (1. - .8 * b.lain));
  let seen = glimpse(b.p + frame.sun.xyz * .06 + b.n * .01, b.luck) * mix(deep, 1., .25) * own;
  let w = vec4f(b.p, 1.);
  return Point(frame.clip * w, b.p, b.n, color, vec2f(seen, deep), frame.steady * w, frame.before * vec4f(b.was, 1.));
}
fn pixels(tuft: Tuft) -> f32 { return .5 * frame.right.w * distance(tuft.root, frame.eye.xyz); }

@vertex fn near(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Point {
  let tuft = tufts[i]; return point(tuft, blade(tuft, v, 4u, pixels(tuft) * .7, 16., 8., 7., 13.));
}
@vertex fn middle(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Point {
  let tuft = tufts[i]; return point(tuft, blade(tuft, v, 2u, pixels(tuft) * .85, 8., 4., 22., 40.));
}
@vertex fn far(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> Point {
  let tuft = tufts[i]; return point(tuft, blade(tuft, v, 1u, pixels(tuft), 4., 2., 90., 130.));
}
@vertex fn shade(@builtin(vertex_index) v: u32, @builtin(instance_index) i: u32) -> @builtin(position) vec4f {
  let tuft = tufts[i]; return frame.clip * vec4f(blade(tuft, v, 2u, .011, 5., 5., 50., 60.).p, 1.);
}

@fragment fn fs(in: Point) -> Pixel {
  let ray = frame.eye.xyz - in.p; let away = length(ray); let eye = ray / away; let sun = frame.sun.xyz;
  var n = normalize(in.n);
  // Blades too thin to tell apart face every way at once.
  let blend = ramp(8., 45., away); let nl = dot(n, sun);
  let front = mix(max(nl * .8 + .2, 0.), .36, blend); let back = mix(max(-nl, 0.), .32, blend);
  let toward = max(dot(-eye, sun), 0.);
  let through = in.color * THROUGH * (back + .5 * pow(toward, 5.));
  let direct = frame.sun_light.rgb / PI * in.light.x * (in.color * front + through);
  n = normalize(n + vec3f(0., .8, 0.));
  // Light that has bounced from straw to straw has taken on its colour.
  let soft = in.color * mix(BOUNCED, vec3f(1.), in.light.y * .6) * ambient(n) * in.light.y;
  return pixel(Lit(direct + soft, soft), in.p, in.now, in.was, 1.);
}
