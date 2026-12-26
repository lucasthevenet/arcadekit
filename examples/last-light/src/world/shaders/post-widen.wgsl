// The wider glow under a narrow one, smooth between its pixels.
fn widened(uv: vec2f) -> vec3f {
  let e = 1. / from.size;
  let a = e * .5; let b = vec2f(a.x, -a.y); let x = vec2f(e.x, 0.); let y = vec2f(0., e.y);
  let near = from(uv + a).rgb + from(uv - a).rgb + from(uv + b).rgb + from(uv - b).rgb;
  let far = from(uv + x).rgb + from(uv - x).rgb + from(uv + y).rgb + from(uv - y).rgb;
  return (near * 2. + far) / 12.;
}
