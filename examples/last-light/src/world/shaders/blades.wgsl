// Each tuft is a few curved blades that leave one root, worked out from the number of a blade and of its corner. Follows
// tuft.wgsl, sight.wgsl and noise.wgsl.
struct Blade { p: vec3f, n: vec3f, height: f32, luck: f32, stalk: f32, lain: f32 }

// The air behind something that rushes past pulls the grass along, and shakes it. `body.w` is its speed.
fn wake(root: vec2f, body: vec4f, way: vec3f, wide: f32, trail: f32, seconds: f32) -> vec2f {
  let speed = body.w; if (speed < 3.) { return vec2f(0.); }
  let q = root - body.xz; let level = normalize(way.xz); let across = vec2f(-level.y, level.x);
  let along = dot(q, level); let aside = dot(q, across);
  if (along > 2. || along < -4. * trail || abs(aside) > 3. * wide) { return vec2f(0.); }
  let near = (1. - ramp(-1., 2., along)) * exp(min(along, 0.) / trail) * exp(-aside * aside / (wide * wide));
  let strength = min(speed / 24., 1.4) * near;
  let shake = sin(seconds * 29. + dot(root, vec2f(3.1, 4.7)));
  return (level * (.95 + .3 * shake) + across * sign(aside) * (.5 + .25 * shake)) * strength;
}
// How far the tips lean, as a share of their length.
fn lean_of(root: vec2f, seconds: f32, away: f32) -> vec2f {
  let wind = frame.wind.xy; let ride = root - wind * frame.wind.z * seconds;
  let gust = ramp(.32, .78, noise2(ride * .085) * .7 + noise2(ride * .27 + 9.) * .3);
  let veer = (noise2(ride * .19 + 40.) - .5) * .3;
  var push = wind * (.1 + (.42 + .16 * frame.wind.w) * gust) + vec2f(-wind.y, wind.x) * veer;
  if (away < 60.) {
    push += wake(root, frame.player, frame.player_way.xyz, 2.4, 4., seconds);
    push += wake(root, frame.rival, frame.rival_way.xyz, 2.4, 4., seconds);
    for (var i = 0; i < 4; i++) {
      let at = tables.traffic.read.at(u32(i)); let way = tables.traffic.read.way(u32(i));
      if (at.w > 0.) { push += wake(root, vec4f(at.xyz, way.w), way.xyz, 3.4, 6., seconds) * 1.2; }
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
fn blade(tuft: Tuft, number: u32, corner: u32, segments: u32, least: f32, full: f32, fewest: f32, start: f32, end: f32) -> Blade {
  let each = segments * 2u + 1u;
  let luck = hash22(vec2f(f32(number) + 1.7, tuft.turn * 91.7)); let more = hash22(luck * 517.3 + 3.1);
  let away = distance(tuft.root, frame.eye);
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
  let seconds = frame.clock;
  let now = reach + lean_of(tuft.root.xz, seconds, away) * soft + way * sin(seconds * beat + turn * 3.) * .035;
  let curve = height * height;
  let stand = height * mix(1., sqrt(1. - min(dot(now, now), .88)), height);
  // Pressed grass lies along the land, no two blades quite alike.
  let down = normalize(press + way * .45 * length(press) + vec2f(0., 1e-5));
  let lies = vec3f(down.x, .03 + .1 * luck.x - dot(up, down), down.y);
  let p = root + mix(vec3f(now.x * curve, stand, now.y * curve), lies * height, lain) * long;

  let along = normalize(mix(vec3f(now.x * 2. * height, 1., now.y * 2. * height), lies, lain)); let eye = normalize(frame.eye - p);
  let own = vec3f(-way.y, 0., way.x); let facing = normalize(cross(along, eye));
  let side = normalize(mix(own * select(-1., 1., dot(own, facing) > 0.), facing, .55));
  let head = f32(segments > 2u && height > .8 && height < 1.);
  let slim = mix(1. - height * height * .85, mix(.4, 1.9, head), stalk);
  let half = max(.0028 * (.7 + .7 * luck.y) * unpack2x16unorm(tuft.thick).x * 2.5 * slim * (1. + .7 * lain), least * select(1., .4, height > .99)) * f32(grown > 0.);
  let edge = select(f32(corner % 2u) * 2. - 1., 0., corner == each - 1u);
  let flat = normalize(cross(side, along));
  let n = normalize(flat * select(-1., 1., dot(flat, eye) > 0.) + side * edge * .7);
  return Blade(p + side * edge * half, n, height, luck.y, stalk, lain);
}
