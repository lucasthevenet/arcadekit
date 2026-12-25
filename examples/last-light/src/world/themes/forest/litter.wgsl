// The floor under redwoods, 2 m: dead needles in a thick felt, sprigs that came down whole, and a few twigs.
var h = 0.; var id = .5; var red = 1.;
for (var i = 0; i < 6; i++) {
  let k = f32(i); let s = straws(uv + .19 * k, 58. + k * 11., 260. + k, .95, .055, 6.28);
  let high = s.x * (.42 + .09 * k);
  if (high > h) { h = high; id = s.y; }
}
let sprig = straws(uv, 21., 270., .9, .07, 6.28); let teeth = abs(fract(sprig.z * 27. + sprig.y) - .5) * 2.;
if (sprig.x > .1 && teeth < .62 + .3 * sprig.y && sprig.x > h * .7) {
  h = max(h, .55 + .4 * sprig.x); id = .25 + .6 * sprig.y; red = 1.18;
}
let n = fbm(uv, 6., 4, 274.); let clump = fbm(uv, 13., 3, 275.);
var color = mix(vec3f(.115, .058, .032), vec3f(.36, .185, .095), id * id) * (.35 + .85 * h);
color *= vec3f(1., 1. / red, 1. / red);
color = mix(vec3f(.045, .028, .018), color, ramp(.05, .3, h)) * (.55 + .95 * n) * (.7 + .6 * clump);
let twig = straws(uv, 11., 272., .9, .021, 6.28); let lies = step(.68, fract(twig.y * 7.3)) * ramp(.05, .2, twig.x);
color = mix(color, vec3f(.25, .185, .13) * (.6 + .6 * twig.y), lies);
return stuff(color, clamp(h * .62 + n * .2 + .3 * twig.x * lies, 0., 1.), .95);
