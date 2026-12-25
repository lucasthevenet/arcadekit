// How much of the sun reaches a point. Three maps follow the rider and a fourth holds everything that never moves.
@group(2) @binding(0) var comparing: sampler_comparison;
@group(2) @binding(1) var body_map: texture_depth_2d;       // the riders, a few metres across
@group(2) @binding(2) var world_maps: texture_depth_2d_array; // 0: near, 1: wide
@group(2) @binding(3) var still_map: texture_depth_2d;      // the whole course, drawn once

const NEAR_TO_WIDE = 160. / 420.; // how deep the two maps are, as `reach` in engine.ts
const TURN = 2.39996323; // the golden angle
const NEXT = mat2x2f(-.7373689, .6754903, -.6754903, -.7373689); // a turn by it
fn arm_at(spin: f32) -> vec2f { return vec2f(cos(spin), sin(spin)); }

fn in_map(at: vec3f, margin: f32) -> bool { return all(abs(at.xy) < vec2f(1. - margin)) && at.z > 0. && at.z < 1.; }
fn to_uv(at: vec3f) -> vec2f { return at.xy * vec2f(.5, -.5) + .5; }

// The nearer the thing that throws the shade, the sharper its edge. Average how far the blockers are first.
fn body_shade(p: vec3f, n: vec3f, spin: f32) -> f32 {
  let at = (frame.sun_body * vec4f(p + n * .012, 1.)).xyz;
  if (!in_map(at, .01)) { return 1.; }
  let uv = to_uv(at); let texel = 1. / vec2f(textureDimensions(body_map));
  var gap = 0.; var found = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 8; i++) {
    let depth = textureLoad(body_map, vec2i(uv / texel + arm * sqrt((f32(i) + .5) / 8.) * 14.), 0); arm = NEXT * arm;
    if (depth < at.z - .0004) { gap += at.z - depth; found += 1.; }
  }
  if (found == 0.) { return 1.; }
  let wide = clamp(gap / found * 26., 1.1, 16.);
  var seen = 0.;
  for (var i = 0; i < 10; i++) {
    let r = sqrt((f32(i) + .5) / 10.) * wide;
    seen += textureSampleCompareLevel(body_map, comparing, uv + arm * r * texel, at.z - .0002);
    arm = NEXT * arm;
  }
  return seen / 10.;
}
fn world_shade(at: vec3f, layer: i32, spin: f32, bias: f32, least: f32, most: f32, taps: i32) -> f32 {
  let uv = to_uv(at); let size = vec2f(textureDimensions(world_maps)); let texel = 1. / size;
  var gap = 0.; var found = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 5; i++) {
    let r = sqrt((f32(i) + .5) / 5.) * most;
    let depth = textureLoad(world_maps, vec2i(uv * size + arm * r), layer, 0); arm = NEXT * arm;
    if (depth < at.z - bias) { gap += at.z - depth; found += 1.; }
  }
  if (found == 0.) { return 1.; }
  let wide = clamp(gap / found * 420., least, most);
  var seen = 0.;
  for (var i = 0; i < taps; i++) {
    let r = sqrt((f32(i) + .5) / f32(taps)) * wide;
    seen += textureSampleCompareLevel(world_maps, comparing, uv + arm * r * texel, layer, at.z - bias);
    arm = NEXT * arm;
  }
  return seen / f32(taps);
}
fn still_shade(p: vec3f, spin: f32) -> f32 {
  let at = (frame.sun_still * vec4f(p, 1.)).xyz;
  if (!in_map(at, .002)) { return 1.; }
  let uv = to_uv(at); let texel = 1. / vec2f(textureDimensions(still_map));
  var seen = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 4; i++) {
    let r = .5 + f32(i) * .5;
    seen += textureSampleCompareLevel(still_map, comparing, uv + arm * r * texel, at.z - .0006); arm = NEXT * arm;
  }
  return seen * .25;
}
// The near map ends some way up towards the sun. Only the wide one knows what stands beyond, and that has a soft edge.
fn beyond(near_at: vec3f, wide_at: vec3f, spin: f32) -> f32 {
  let uv = to_uv(wide_at); let texel = 1. / vec2f(textureDimensions(world_maps));
  let depth = wide_at.z - near_at.z * NEAR_TO_WIDE;
  var seen = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 4; i++) {
    let r = 1. + f32(i) * 1.5;
    seen += textureSampleCompareLevel(world_maps, comparing, uv + arm * r * texel, 1, depth); arm = NEXT * arm;
  }
  return seen * .25;
}

// Where the near and the wide map have a point. Step off its surface, further where the sun only grazes it.
struct Mapped { near: vec3f, wide: vec3f }
fn mapped(p: vec3f, n: vec3f) -> Mapped {
  let graze = 1. - clamp(dot(n, frame.sun.xyz), 0., 1.);
  return Mapped((frame.sun_near * vec4f(p + n * (.015 + .05 * graze), 1.)).xyz,
    (frame.sun_wide * vec4f(p + n * (.04 + .16 * graze), 1.)).xyz);
}
// Shade from everything but the riders' own bodies.
fn open_sun(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  let spin = blue(pixel, vec2f(11., 29.)) * 2. * PI;
  let at = mapped(p, n); let near_at = at.near; let wide_at = at.wide;
  let near_edge = select(0., 1. - ramp(.86, .98, max(abs(near_at.x), abs(near_at.y))), in_map(near_at, 0.));
  if (near_edge == 1.) { return min(world_shade(near_at, 0, spin, .0003, 1., 6., 8), beyond(near_at, wide_at, spin)); }
  let wide_edge = 1. - ramp(.88, .98, max(abs(wide_at.x), abs(wide_at.y)));
  if (wide_edge <= 0. || !in_map(wide_at, 0.)) { return still_shade(p + n * .5, spin); }
  var seen = world_shade(wide_at, 1, spin, .0004, 1., 5., 6);
  if (wide_edge < 1.) { seen = mix(still_shade(p + n * .5, spin), seen, wide_edge); }
  if (near_edge > 0.) { seen = min(seen, mix(1., world_shade(near_at, 0, spin, .0003, 1., 6., 8), near_edge)); }
  return seen;
}
// The same on a rider. The shade of trees rushes over him while he stands still in the picture, so the blend over time
// cannot even out random reads. Take more of them, always at the same places, and give the shade one soft edge.
fn steady_sun(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  let at = mapped(p, n); if (!in_map(at.near, .14)) { return open_sun(p, n, pixel); }
  let uv = to_uv(at.near); let far_uv = to_uv(at.wide); let texel = 1. / vec2f(textureDimensions(world_maps));
  let depth = at.wide.z - at.near.z * NEAR_TO_WIDE; // as in `beyond`
  var seen = 0.; var far = 0.; var arm = vec2f(1., 0.);
  for (var i = 0; i < 16; i++) {
    let off = arm * sqrt((f32(i) + .5) / 16.) * texel; arm = NEXT * arm;
    seen += textureSampleCompareLevel(world_maps, comparing, uv + off * 6., 0, at.near.z - .0003);
    if (i % 2 == 0) { far += textureSampleCompareLevel(world_maps, comparing, far_uv + off * 3., 1, depth); }
  }
  return min(seen / 16., far / 8.);
}
fn sunshine(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  let open = open_sun(p, n, pixel);
  if (open <= .002) { return 0.; }
  return open * body_shade(p, n, blue(pixel, vec2f(37., 5.)) * 2. * PI);
}

// ---- soft shade that riders and cars leave on the ground, worked out from capsules
fn bar_shade(p: vec3f, n: vec3f, bar: Bar) -> f32 {
  let along = bar.end.xyz - bar.start.xyz; let half = dot(along, along) * .25; let r = bar.start.w;
  let t = clamp(dot(p - bar.start.xyz, along) / max(half * 4., 1e-6), 0., 1.);
  let away = bar.start.xyz + along * t - p; let d2 = max(dot(away, away), 1e-8);
  let facing = clamp(dot(n, away) / sqrt(d2) + .15, 0., 1.);
  // A point inside the bar counts as one on its skin, and light from around the other side always finds a way in.
  let near = max(d2, r * r);
  return .74 * facing * r * sqrt((r * r + half) / ((near + half) * near));
}
fn contact(p: vec3f, n: vec3f) -> f32 {
  var open = 1.;
  if (distance(p, frame.player.xyz) < 3.) { for (var i = 0; i < 16; i++) { let bar = frame.bars[i]; if (bar.start.w > 0.) { open *= 1. - bar_shade(p, n, bar); } } }
  if (distance(p, frame.rival.xyz) < 3.) { for (var i = 16; i < 32; i++) { let bar = frame.bars[i]; if (bar.start.w > 0.) { open *= 1. - bar_shade(p, n, bar); } } }
  for (var i = 0; i < 4; i++) {
    let car = frame.cars[i]; if (car.at.w == 0.) { continue; }
    let q = p - car.at.xyz; let along = dot(q, car.way.xyz); let across = dot(q, normalize(cross(car.way.xyz, vec3f(0., 1., 0.))));
    let out = length(max(abs(vec2f(along, across)) - vec2f(1.9, .66), vec2f(0.)));
    open *= 1. - .93 * exp(-out * out * 5.) * exp(-max(q.y, 0.) * 2.);
  }
  return open;
}
