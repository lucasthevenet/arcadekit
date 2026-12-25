// Dry grass. Each copy is a tuft of curved blades that leave one root, worked out from the number of the vertex.
struct Tuft { root: vec3f, tall: f32, turn: f32, thick: f32, tint: f32, slope: u32 }
@group(1) @binding(0) var<storage, read> tufts: array<Tuft>;

struct Blade { p: vec3f, was: vec3f, n: vec3f, height: f32, luck: f32, stalk: f32 }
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
fn blade(tuft: Tuft, vertex: u32, segments: u32, least: f32, full: f32, fewest: f32, start: f32, end: f32) -> Blade {
  let each = segments * 2u + 1u; let number = vertex / each; let corner = vertex % each;
  let luck = hash22(vec2f(f32(number) + 1.7, tuft.turn * 91.7)); let more = hash22(luck * 517.3 + 3.1);
  let away = distance(tuft.root, frame.eye.xyz);
  // Blades that the next level leaves out sink away before it takes over.
  let left = mix(full, fewest, clamp((away - start) / (end - start), 0., 1.));
  let grown = clamp(left - f32(number) + 1., 0., 1.);
  let turn = tuft.turn + f32(number) * 2.39996; let way = vec2f(cos(turn), sin(turn));
  // One blade in five is a stalk that carries seeds above all the others.
  let stalk = step(.8, more.y);
  let long = tuft.tall * mix(.5 + .6 * luck.x, 1.2 + .35 * luck.x, stalk) * grown;
  let t = f32(corner / 2u) / f32(segments);
  let height = select(1. - (1. - t) * (1. - t) * .8 - .2 * (1. - t), 1., corner == each - 1u);

  let up = unpack2x16snorm(tuft.slope) * 2.; let root = tuft.root + vec3f(way.x, 0., way.y) * (.02 + .13 * luck.y) - vec3f(0., .04, 0.);
  let reach = way * (.1 + .55 * more.x * more.x) * mix(1., .6, stalk) + up * .15;
  let soft = .75 + .5 * more.y; let beat = 7. + 4. * luck.x;
  let seconds = frame.eye.w; let gone = max(frame.up.w, 0.);
  let now = reach + lean_of(tuft.root.xz, seconds, 0., away) * soft + way * sin(seconds * beat + turn * 3.) * .035;
  let then = reach + lean_of(tuft.root.xz, seconds - gone, gone, away) * soft
    + way * sin((seconds - gone) * beat + turn * 3.) * .035;
  let curve = height * height;
  let stand = height * mix(1., sqrt(1. - min(dot(now, now), .88)), height);
  let stood = height * mix(1., sqrt(1. - min(dot(then, then), .88)), height);
  let p = root + vec3f(now.x * curve, stand, now.y * curve) * long;
  let was = root + vec3f(then.x * curve, stood, then.y * curve) * long;

  let along = normalize(vec3f(now.x * 2. * height, 1., now.y * 2. * height)); let eye = normalize(frame.eye.xyz - p);
  let own = vec3f(-way.y, 0., way.x); let facing = normalize(cross(along, eye));
  let side = normalize(mix(own * select(-1., 1., dot(own, facing) > 0.), facing, .55));
  let head = f32(segments > 2u && height > .8 && height < 1.);
  let slim = mix(1. - height * height * .85, mix(.4, 1.9, head), stalk);
  let half = max(.0028 * (.7 + .7 * luck.y) * tuft.thick * slim, least * select(1., .4, height > .99)) * f32(grown > 0.);
  let edge = select(f32(corner % 2u) * 2. - 1., 0., corner == each - 1u);
  let flat = normalize(cross(side, along));
  let n = normalize(flat * select(-1., 1., dot(flat, eye) > 0.) + side * edge * .7);
  return Blade(p + side * edge * half, was + side * edge * half, n, height, luck.y, stalk);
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
  let spot = tuft.root.xz;
  let patches = noise2(spot * .23) * .55 + noise2(spot * 1.1 + 20.) * .45;
  let straw = mix(vec3f(.2, .13, .076), vec3f(.38, .287, .185), ramp(.25, .75, patches + (b.luck - .5) * .6));
  let pale = mix(straw, mix(vec3f(.45, .37, .265), vec3f(.31, .215, .14), b.stalk), ramp(.55, 1., b.height) * .8);
  let base = mix(vec3f(.075, .05, .029), vec3f(.1, .11, .045), tuft.tint);
  let sap = mix(vec3f(1.), vec3f(.75, .95, .6), tuft.tint * .5 * (1. - b.height));
  let color = mix(base, pale, ramp(-.05, .62, b.height)) * sap;
  // The meadow hides the feet of its blades from the sun and from the sky.
  let deep = mix(.3, 1., ramp(.0, .65, b.height));
  let seen = glimpse(b.p + frame.sun.xyz * .06 + b.n * .01, b.luck) * mix(deep, 1., .25);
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
  let front = mix(max(nl, 0.), .32, blend); let back = mix(max(-nl, 0.), .32, blend);
  let toward = max(dot(-eye, sun), 0.);
  let through = in.color * vec3f(1.25, .9, .5) * (back * 1.15 + .55 * pow(toward, 5.));
  let direct = frame.sun_light.rgb / PI * in.light.x * (in.color * front + through);
  n = normalize(n + vec3f(0., .8, 0.));
  // Light that has bounced from straw to straw has taken on its colour.
  let soft = in.color * mix(vec3f(1.12, .92, .66), vec3f(1.), in.light.y) * ambient(n) * in.light.y;
  return pixel(Lit(direct + soft, soft), in.p, in.now, in.was, 1.);
}
