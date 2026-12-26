// What a film sees while its shutter is open. Tiles find the longest streak around, then every pixel gathers along it.

// Speed draws the rim of the picture out further than the lens alone would.
fn rush(uv: vec2f) -> f32 {
  let off = (uv - vec2f(.5, .44)) * vec2f(1.15, 1.);
  return 1. + .7 * ramp(10., 28., frame.player.w) * ramp(.16, .56, length(off));
}
// How long a thing drags over the picture while the shutter is open, in drawn pixels, and how far away it is.
fn drag(pixel: vec2f, uv: vec2f) -> vec4f {
  let drawn = view.pixel(vec2u(pixel)); let whose = select(THING, seen_in(drawn).whose, drawn.a > 0.);
  let v = view.moved(uv) * view.size * blur_of(uv, whose) * frame.open * rush(uv);
  let long = length(v); let most = view.size.y / 4.5;
  let kept = ramp(1., 5., long * 1080. / view.size.y) * min(1., most / max(long, 1e-3));
  return vec4f(v * kept, far_at(uv), 0.);
}
