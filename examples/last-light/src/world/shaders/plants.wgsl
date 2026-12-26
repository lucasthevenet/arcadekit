// Grass in the colours of the theme. Follows blades.wgsl and maps.wgsl.
// How much of the sun a blade gets, asked once for each corner.
fn glimpse(p: vec3f, luck: f32) -> f32 {
  if (rim(suns.wide.project(p)) > .96) { return still_shade(p, vec3f(0.), luck * 6.); }
  return min(suns.wide.lit(p, vec3f(0.)), min(suns.near.lit(p, vec3f(0.)), suns.body.lit(p, vec3f(0.))));
}
struct Hue { color: vec3f, light: vec2f } // light: share of the sun, share of the sky
fn hue(tuft: Tuft, b: Blade) -> Hue {
  let look = unpack4x8unorm(tuft.look); let green = look.x; let bunch = look.y; let off = look.zw * 2. - 1.;
  let pick = noise2(tuft.root.xz * .23) * .4 + bunch * .6 + (b.luck - .5) * .45;
  let straw = mix(mix(STRAW_DARK, STRAW_LIGHT, ramp(.2, .8, pick)), HUSK, ramp(.27, .15, bunch) * .85);
  let pale = mix(straw, mix(TIP, SEEDS, b.stalk), ramp(.55, 1., b.height) * .8 * ramp(.1, .3, bunch));
  let base = mix(FOOT, FOOT_GREEN, green);
  let sap = mix(vec3f(1.), SAP, green * .6 * (1. - b.height));
  let color = mix(base, pale, ramp(-.05, .7, b.height)) * sap * mix(.78, 1.12, fract(bunch * 7.3));
  // The meadow hides the feet of its blades from the sun and from the sky, and each bunch its far side from the sun.
  let deep = mix(mix(.14, 1., ramp(.0, .8, b.height)), .8, b.lain);
  let sunward = dot(off, normalize(frame.sun.xz)); let path = sqrt(max(0., 1. - dot(off, off) + sunward * sunward)) - sunward;
  let own = exp(-1.7 * path * (1. - .85 * ramp(.3, 1., b.height)) * (1. - .8 * b.lain));
  let seen = glimpse(b.p + frame.sun * .06 + b.n * .01, b.luck) * mix(deep, 1., .25) * own;
  return Hue(color, vec2f(seen, deep));
}
