// The gaps between the reads leave grain. Close them along the same streak.
fn mend(pixel: vec2f, uv: vec2f) -> vec4f {
  let here = paints.streaked.pixel(vec2u(pixel));
  if (here.a < 2.) { return here; }
  let me = trail(pixel, uv, 0.); let gap = me.way / reads(length(me.way));
  var sum = vec4f(here.rgb, 1.);
  for (var i = -3; i <= 3; i++) {
    if (i == 0) { continue; }
    let c = paints.streaked(uv + gap * f32(i) / 3.5 * .9 / view.size);
    sum += vec4f(c.rgb, 1.) * ramp(.25, .6, c.a / here.a);
  }
  return vec4f(sum.rgb / sum.a, here.a);
}
