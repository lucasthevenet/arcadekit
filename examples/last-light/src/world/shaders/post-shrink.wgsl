// Half of a picture at half its size, without a flash where a lone pixel is bright.
fn five(uv: vec2f) -> vec3f {
  let e = 1. / from.size;
  return from(uv).rgb * .5
    + (from(uv + e).rgb + from(uv - e).rgb + from(uv + vec2f(e.x, -e.y)).rgb + from(uv + vec2f(-e.x, e.y)).rgb) * .125;
}
