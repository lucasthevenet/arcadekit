// How much of the sun reaches a point. Three maps follow the rider and a fourth holds everything that never moves. A map
// only says whether something stands between a point and the sun, so how far away that is has to be tried: a point that
// is moved towards the sun, past what throws the shade, is lit again.
const TURN = 2.39996323; // the golden angle
const NEXT = mat2x2f(-.7373689, .6754903, -.6754903, -.7373689); // a turn by it
fn arm_at(spin: f32) -> vec2f { return vec2f(cos(spin), sin(spin)); }
fn aslant(arm: vec2f) -> vec3f { return frame.aside * arm.x + frame.over * arm.y; }

fn by_rider(p: vec3f, far: f32) -> bool {
  return distance(p, frame.player.xyz) < far || distance(p, frame.rival.xyz) < far;
}
fn body_shade(p: vec3f, n: vec3f, spin: f32) -> f32 {
  if (!by_rider(p, 12.)) { return 1.; }
  // The nearer the thing that throws the shade, the sharper its edge.
  let wide = mix(.026, .0035, suns.body.lit(p + frame.sun * .9, n));
  var seen = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 4; i++) {
    seen += suns.body.lit(p + aslant(arm) * sqrt((f32(i) + .5) / 4.) * wide, n); arm = NEXT * arm;
  }
  return seen * .25;
}
// The near map ends some way up towards the sun, and only the wide one knows what stands beyond. Each ray asks both, since
// a shadow that is cut in two there would have a soft edge on either side and light in between.
fn above_near(p: vec3f) -> vec3f { return p + frame.sun * (dot(suns.near.at - p, frame.sun) - 1.); }
fn near_shade(p: vec3f, n: vec3f, spin: f32) -> f32 {
  let above = above_near(p); var arm = arm_at(spin);
  let wide = mix(.13, .03, suns.near.lit(p + frame.sun * 1.4, n));
  // What throws it from twice as far has a softer edge.
  let far = mix(.45, wide, suns.wide.lit(above + frame.sun * 36. + aslant(arm) * .3, n));
  var seen = 0.;
  for (var i = 0; i < 6; i++) {
    let off = aslant(arm) * sqrt(f32(i) / 5.); arm = NEXT * arm;
    seen += min(suns.near.lit(p + off * wide, n), suns.wide.lit(above + off * far, n));
  }
  return seen / 6.;
}
fn wide_shade(p: vec3f, n: vec3f, spin: f32, wide: f32) -> f32 {
  var seen = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 4; i++) {
    seen += suns.wide.lit(p + aslant(arm) * sqrt((f32(i) + .5) / 4.) * wide, n); arm = NEXT * arm;
  }
  return seen * .25;
}
fn still_shade(p: vec3f, n: vec3f, spin: f32) -> f32 {
  var seen = 0.; var arm = arm_at(spin);
  for (var i = 0; i < 2; i++) { seen += suns.still.lit(p + aslant(arm) * .5, n); arm = NEXT * arm; }
  return seen * .5;
}
// How far out a point lies on a map: 0 in its middle, 1 at its rim.
fn rim(at: vec3f) -> f32 { let q = abs(at.xy * 2. - 1.); return max(q.x, q.y); }
