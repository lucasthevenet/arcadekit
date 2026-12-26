// Massive sandstone, about 5 m: scars where slabs burst off, ragged edges between them, the fine sheets the sand once
// lay in, hollows that salt has eaten, and a few long cracks.
let bend = vec2f(fbm(uv, 3., 6, 30.), fbm(uv, 3., 6, 36.)) - .5;
let shiver = vec2f(fbm(uv, 17., 4, 42.), fbm(uv, 17., 4, 46.)) - .5;
let q = uv + bend * .2 + shiver * .035; let rotten = ramp(.4, .62, fbm(uv, 4., 5, 33.));
let scar = cell(q, vec2f(3., 4.), 31.); let slab = cell(q + bend.yx * .12, vec2f(8., 11.), 40.);
let flake = cell(q + shiver.yx * .05, vec2f(23., 34.), 32.);
let burst = (scar.id.x - .5) * .3 + dot(scar.off, scar.id.yz - .5) * .7
  + ((slab.id.x - .5) * .2 + dot(slab.off, slab.id.yz - .5) * .7) * mix(.35, 1., rotten)
  + ((flake.id.x - .5) * .16 + dot(flake.off, flake.id.yz - .5) * .5) * rotten;
var craggy = 0.; var weight = .5; var cells = 6.;
for (var i = 0; i < 6; i++) {
  let r = 1. - abs(value(q, cells, 60. + f32(i)) * 2. - 1.); craggy += weight * r * r; cells *= 2.; weight *= .58;
}
let lain = grain(uv + bend * .07, vec2f(3., 64.), 34.) * .55 + grain(uv + bend * .07, vec2f(7., 151.), 35.) * .45;
let eaten = ramp(.6, .74, value(q, 21., 37.) * .7 + value(q, 47., 38.) * .3) * ramp(.5, .7, fbm(uv, 5., 3, 39.));
let long = cell(q + bend * .1, vec2f(5., 2.), 41.);
let split = mix(1., ramp(0., .03, long.rim), ramp(.52, .66, fbm(uv, 4., 3, 43.)))
  * mix(1., ramp(0., .05, slab.rim), .75 * ramp(.55, .7, fbm(uv, 6., 3, 44.)));
let grit = value(uv, 330., 48.) * .5 + value(uv, 170., 49.) * .5;
let h = clamp((.1 + burst + craggy * .62 + (lain - .5) * .13 + (grit - .5) * .12 - eaten * .3) * mix(.35, 1., split), 0., 1.);
let stain = fbm(uv, 3., 6, 45.);
var color = mix(vec3f(.25, .134, .083), vec3f(.54, .315, .195), spread(stain * .65 + lain * .35));
color = mix(color, vec3f(.6, .43, .31), ramp(.55, .9, craggy + rotten * .2) * .5);
return stuff(color * (.42 + .95 * h) * (.76 + .48 * grit) * mix(.35, 1., split) * (1. - .4 * eaten), h, .9);
