// The longest streak in each tile.
fn longest(pixel: vec2f) -> vec4f {
  let side = side_of_tile(); let corner = floor(floor(pixel) * side); var most = vec2f(0.);
  for (var y = 0.; y < side.y; y += 2.) { for (var x = 0.; x < side.x; x += 2.) {
    let v = paints.flow.pixel(within(vec2i(corner + vec2f(x, y)))).xy; most = select(most, v, dot(v, v) > dot(most, most));
  } }
  return vec4f(most, 0., 0.);
}
