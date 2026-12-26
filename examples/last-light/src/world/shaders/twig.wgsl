// A card of leaves carries a twig with leaves on both sides, broad or slender. `side` tells the halves of a leaf apart.
struct Leaf { cover: f32, side: f32, luck: f32 }
fn twig(uv: vec2f, soft: f32, slender: f32, seed: f32) -> Leaf {
  let pairs = floor(mix(5., 10., slender)); let bow = (fract(seed * 97.) - .5) * .3;
  let x = uv.x - .5 - bow * uv.y * (1. - uv.y) * 2.; let hand = step(0., x); let out = abs(x); let rise = mix(.75, 1.2, slender);
  let stem = ramp(soft, 0., out - .008) * step(uv.y, .85);
  let row = floor((uv.y - out * rise) * pairs - .5 * hand); let luck = hash21(vec2f(row * 2. + hand, seed * 255.));
  // Some leaves have fallen, and no two are of the same length.
  if (row < 0. || row >= pairs || luck > .88) { return Leaf(stem, 1., .2); }
  let start = (row + .5 * hand + .42 + .16 * fract(luck * 7.)) / pairs;
  let t = out / (mix(.44, .36, slender) * (.55 + .5 * luck) * (1. - .4 * row / pairs));
  let away = (uv.y - out * rise - start) / sqrt(1. + rise * rise);
  let wide = mix(.33, .26, slender) / pairs * sqrt(clamp(t, 0., 1.)) * (1. - t) * 2.6;
  return Leaf(max(select(0., ramp(-soft, soft, wide - abs(away)), t < 1.), stem), sign(away), luck);
}
// The same with `count` twigs along the card and across it, so that leaves stay small on the few large cards of far plants.
fn twigs(uv: vec2f, soft: f32, slender: f32, seed: f32, count: f32) -> Leaf {
  if (count < 1.5) { return twig(uv, soft, slender, seed); }
  let q = uv * count; let id = min(floor(q), vec2f(count - 1.)); let luck = hash22(id + seed * 255.);
  var at = q - id; if (luck.x > .5) { at = at.yx; } if (luck.y > .5) { at.y = 1. - at.y; }
  return twig(at, soft * count, slender, fract(seed + luck.x));
}
// The holes in a card, for its shade.
fn cut_leaves(kind: u32, uv: vec2f, traits: vec4f, count: f32) -> bool {
  return kind == 4u && uv.x > 0. && twigs(uv, .01, traits.x, traits.z, count).cover < .5;
}
