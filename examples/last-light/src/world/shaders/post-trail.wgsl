// Which way a pixel gathers.

// The share of a pixel that a sharp thing takes, from what `settle` wrote.
fn held_by(a: f32) -> f32 { return floor(a / 16.) / 31.; }
fn partly(held: f32) -> bool { return held > .04 && held < .97; }
fn corner(i: i32) -> vec2i { return vec2i((i & 1) * 2 - 1, (i >> 1) * 2 - 1); }

struct Trail { way: vec2f, own: f32, z: f32, at: vec2f }
// The direction to gather in. Where a surface moves much like its surroundings its own motion serves better, because it
// changes smoothly from pixel to pixel and lets the road fan out.
fn trail(pixel: vec2f, uv: vec2f, held: f32) -> Trail {
  let spot = (uv + view.shift) * view.size; var own = paints.flow.pixel(within(vec2i(spot))).xyz;
  // Where a sharp thing takes only a share of the pixel, follow what rushes past behind it.
  if (partly(held) && length(own.xy) < 1.) {
    let mine = own;
    for (var i = 0; i < 4; i++) {
      let there = paints.flow.pixel(within(vec2i(spot) + corner(i))).xyz;
      if (there.z * .96 > mine.z && dot(there.xy, there.xy) > dot(own.xy, own.xy)) { own = there; }
    }
  }
  let loose = (hash22(pixel) - .5) * .8;
  let size = paints.around.size; let tile = clamp(floor(uv * size + loose), vec2f(0.), size - 1.);
  let main = paints.around.pixel(vec2u(tile)).xy;
  let same = ramp(.3, .7, dot(own.xy, main) / max(dot(main, main), 1e-3));
  return Trail(mix(main, own.xy, same), length(own.xy), own.z, spot);
}
fn still_grain(p: vec2f) -> f32 { return fract(52.9829189 * fract(dot(p, vec2f(.06711056, .00583715)))); }

// A short streak needs only a few reads.
fn reads(long: f32) -> f32 { return clamp(ceil(long * .7), 4., 11.); }
