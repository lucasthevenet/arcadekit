// The surfaces that bake.ts has painted, by the numbers of their layers. Follows shelf.wgsl and common.wgsl.
// Where to read, so that a surface that is seen flat along it stays sharp. A card chooses the size of a picture by how
// far apart the four pixels of a block read it, and takes the longer side. So this brings them together along that side,
// to a place in the block that is another one each time, and the blend over time does the rest. dx and dy are the
// steps to the next pixels.
fn sharp(uv: vec2f, dx: vec2f, dy: vec2f, most: f32) -> vec2f {
  let at = floor(at_pixel); let block = floor(at * .5); let odd = at - block * 2. - .5;
  let long = max(vec2f(length(dx), length(dy)), vec2f(1e-9));
  let goal = max(min(long.x, long.y), max(long.x, long.y) / most);
  let less = 1. - min(vec2f(1.), goal / long);
  let luck = vec2f(blue(block, vec2f(5., 33.)), blue(block, vec2f(41., 9.))) * 2. - 1.;
  return uv + dx * (luck.x * .9 - odd.x) * less.x + dy * (luck.y * .9 - odd.y) * less.y;
}
fn look(layer: i32, uv: vec2f, dx: vec2f, dy: vec2f) -> Look {
  return unpacked(paints.surface(shelf(layer), sharp(uv, dx, dy, 8.)));
}
// Clouds of numbers need no fine filter along the slope.
fn marks(uv: vec2f, dx: vec2f, dy: vec2f) -> vec4f {
  let c = paints.numbers(shelf(MARKS), sharp(uv, dx, dy, 32.));
  return vec4f(split_in(c.x, 4096.), split_in(c.y, 4096.)) / 4095.;
}
// The same blurred, 2^level pixels of the surface wide. When the four pixels of a block read so far apart, a card takes
// a picture that small.
fn cloudy(uv: vec2f, dx: vec2f, dy: vec2f, level: f32) -> vec4f {
  let at = floor(at_pixel); let odd = at - floor(at * .5) * 2. - .5; let wide = exp2(level) / GRAIN;
  let c = paints.numbers(shelf(MARKS), uv - dx * odd.x - dy * odd.y + odd * max(wide, max(length(dx), length(dy))));
  return vec4f(split_in(c.x, 4096.), split_in(c.y, 4096.)) / 4095.;
}
