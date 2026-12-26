// Every pixel takes the colours of what sweeps past it.

// A pixel on the outline of a sharp thing in front: lay as much of that thing as it holds over the blurred ground.
fn outline(uv: vec2f, here: vec4f, blurred: vec4f, me: Trail) -> vec4f {
  let held = held_by(here.a); var inward = vec2f(0.);
  if (!partly(held)) { return blurred; }
  for (var i = 0; i < 4; i++) {
    let there = paints.flow.pixel(within(vec2i(me.at) + corner(i)));
    if (there.z < me.z * .96 && length(there.xy) < 1.) { inward += vec2f(corner(i)); }
  }
  if (all(inward == vec2f(0.))) { return blurred; }
  // The pictures on both sides tell what the thing looks like without the ground in this pixel.
  let step = normalize(inward) * 1.5 / view.size;
  let more = paints.settled(uv + step);
  let less = paints.settled(uv - step);
  let thing = here.rgb + (1. - held) * max(held_by(more.a) - held_by(less.a), 0.) * (more.rgb - less.rgb);
  // `mend` must not carry that colour into the ground beside it.
  return vec4f(mix(blurred.rgb, max(thing, vec3f(0.)), held), blurred.a * (1. - ramp(0., .3, held)));
}

// The ground beside a sharp thing holds some of its colour, which must not get into the streaks.
fn clean(own: f32, a: f32) -> f32 { return select(max(1. - ramp(0., .3, held_by(a)), .02), 1., own < 1.); }
fn gather(pixel: vec2f, uv: vec2f) -> vec4f {
  let here = paints.settled.pixel(vec2u(pixel)); let me = trail(pixel, uv, held_by(here.a)); let long = length(me.way);
  if (long < 1.) { return vec4f(here.rgb, 0.); }
  // Noise hides the gaps between the reads. In a short streak there are none, and noise would only break up outlines.
  let taps = reads(long); let start = mix(.5, still_grain(pixel), ramp(.6, 1.4, long / taps));
  // Two sums: what sweeps past in front of this point, and the point's own surface with what lies behind it.
  var front = vec4f(0.); var body = vec4f(here.rgb, 1.) * clean(me.own, here.a);
  for (var i = 0.; i < taps; i += 1.) {
    let t = (i + start) / taps - .5; let off = me.way * t; let far = abs(t) * long * 2.;
    let there = paints.flow.pixel(within(vec2i(me.at + off))); let z = there.z; let theirs = length(there.xy);
    let c = paints.settled(uv + off / view.size);
    let nearer = ramp(.02, .08, (me.z - z) / me.z); let beyond = ramp(.02, .08, (z - me.z) / z);
    front += vec4f(c.rgb, 1.) * nearer * (1. - ramp(.9, 1.1, far / max(theirs, .5)));
    // A sharp thing at the same distance, such as a wheel on the road, must not smear into it.
    let joins = max(beyond, ramp(.1, .4, theirs / max(me.own, .5)));
    body += vec4f(c.rgb, 1.) * clean(theirs, c.a) * (1. - nearer) * joins * (1. - ramp(.9, 1.1, far / max(me.own, .5)));
  }
  let covered = clamp(front.a / taps, 0., 1.);
  let result = mix(body.rgb / body.a, front.rgb / max(front.a, 1e-3), covered);
  return outline(uv, here, vec4f(result, max(me.own, long * covered)), me);
}
