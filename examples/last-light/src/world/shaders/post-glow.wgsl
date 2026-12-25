// Light that spreads in the lens, and how far the eye opens.
@group(1) @binding(0) var picture: texture_2d<f32>;
@group(1) @binding(1) var depths: texture_depth_2d;
@group(1) @binding(2) var eye_was: texture_2d<f32>;

fn tap(uv: vec2f) -> vec3f { return textureSampleLevel(picture, clamped, uv, 0.).rgb; }
fn five(uv: vec2f) -> vec3f {
  let e = 1. / vec2f(textureDimensions(picture));
  return tap(uv) * .5 + (tap(uv + e) + tap(uv - e) + tap(uv + vec2f(e.x, -e.y)) + tap(uv + vec2f(-e.x, e.y))) * .125;
}
// The first step averages squashed colours, so a lone glint does not flash, and only then returns to real light.
@fragment fn first(in: Corner) -> @location(0) vec4f { return vec4f(min(unsquash(five(in.uv)), vec3f(40.)), 1.); }
@fragment fn shrink(in: Corner) -> @location(0) vec4f { return vec4f(five(in.uv), 1.); }
@fragment fn widen(in: Corner) -> @location(0) vec4f {
  let e = 1. / vec2f(textureDimensions(picture));
  let a = e * .5; let b = vec2f(a.x, -a.y); let x = vec2f(e.x, 0.); let y = vec2f(0., e.y);
  let near = tap(in.uv + a) + tap(in.uv - a) + tap(in.uv + b) + tap(in.uv - b);
  let far = tap(in.uv + x) + tap(in.uv - x) + tap(in.uv + y) + tap(in.uv - y);
  return vec4f((near * 2. + far) / 12., 1.);
}

fn sky_at(uv: vec2f) -> f32 {
  if (any(uv < vec2f(0.)) || any(uv > vec2f(1.))) { return 0.; }
  return select(0., 1., textureLoad(depths, within(vec2i(uv * frame.size.xy)), 0) == 0.);
}
// One pixel that remembers. x: exposure, y: how much of the sun's disc is seen, z: how much of the sky close around it.
@fragment fn adapt(in: Corner) -> @location(0) vec4f {
  var sum = 0.; var weight = 0.;
  for (var y = 0; y < 7; y++) { for (var x = 0; x < 10; x++) {
    let uv = (vec2f(f32(x), f32(y)) + .5) / vec2f(10., 7.); let off = (uv - vec2f(.5, .62)) * vec2f(1.1, 1.5);
    let w = exp(-3.2 * dot(off, off)); sum += w * log2(luma(tap(uv)) + .004); weight += w;
  } }
  // Correct only part of the way: dusk should look darker than noon, and a shaded cutting darker than the open road.
  let light = sum / weight; let goal = exp2(clamp((-3.1 - light) * .55, -1.3, 1.3));

  let sun = frame.steady * vec4f(frame.sun.xyz, 0.);
  var disc = 0.; var near = 0.;
  if (sun.w > 0.) {
    let middle = sun.xy / sun.w * vec2f(.5, -.5) + .5;
    let metre = .5 / vec2f(length(frame.right.xyz), length(frame.up.xyz));
    for (var i = 0; i < 24; i++) {
      let r = sqrt((f32(i) + .5) / 24.); let way = vec2f(cos(f32(i) * TURN), sin(f32(i) * TURN)) * r * metre;
      disc += sky_at(middle + way * .006) / 24.; near += sky_at(middle + way * .06) / 24.;
    }
  }
  let now = vec3f(goal, disc, near); let dt = frame.up.w;
  if (dt < 0.) { return vec4f(now, 1.); }
  let was = textureLoad(eye_was, vec2i(0), 0).xyz;
  // The eye closes faster than it opens.
  let pace = vec3f(select(1.1, 2.6, now.x < was.x), 22., select(5., 9., now.z < was.z));
  return vec4f(mix(now, was, exp(-pace * dt)), 1.);
}
