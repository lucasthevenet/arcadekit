// Thin beds of sandstone as they come out of the wall, 5 m along by 2.5 m up. Hard sheets stand out, soft ones crumble.
let sag = vec2f(fbm(uv, 4., 5, 204.), fbm(uv, 3., 6, 200.)) - .5;
let ragged = vec2f(fbm(uv, 19., 4, 205.), fbm(uv, 15., 4, 206.)) - .5;
let q = uv + sag * vec2f(.03, .1) + ragged * .022;
let sheets = grain(q, vec2f(2., 7.), 210.) * .44 + grain(q, vec2f(4., 17.), 211.) * .34
  + grain(q, vec2f(11., 41.), 212.) * .16 + grain(q, vec2f(29., 97.), 213.) * .06;
let hard = ramp(.36, .5, sheets) * .5 + ramp(.52, .62, sheets) * .5;
let crumbled = ramp(.42, .62, fbm(uv, 5., 4, 217.));
let block = cell(q + sag * .05, vec2f(8., 11.), 215.); let chip = cell(q + sag.yx * .06, vec2f(27., 41.), 216.);
let broken = (block.id.x - .5) * .34 + dot(block.off, block.id.yz - .5) * .6
  + ((chip.id.x - .5) * .3 + dot(chip.off, chip.id.yz - .5) * .6) * crumbled;
let split = mix(1., ramp(0., .055, block.rim), ramp(.38, .58, fbm(uv, 7., 3, 218.)))
  * mix(1., ramp(0., .1, chip.rim), .6 * crumbled);
let grit = value(uv, 400., 219.) * .5 + value(uv, 190., 220.) * .5;
let h = clamp((.12 + .44 * hard + broken + .3 * sheets + grit * .07) * mix(.3, 1., split), 0., 1.);
let age = grain(q, vec2f(2., 9.), 221.) * .4 + grain(q, vec2f(5., 27.), 222.) * .2 + fbm(uv, 5., 6, 224.) * .4;
var color = mix(vec3f(.24, .125, .079), vec3f(.58, .38, .25), spread(age));
color = mix(color, vec3f(.31, .145, .09), ramp(.55, .8, fbm(uv, 3., 5, 223.)) * .5);
return stuff(color * (.5 + .7 * h) * (.78 + .44 * grit) * mix(.4, 1., split), h, .9);
