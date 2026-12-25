// Bark of an old redwood, some 1.5 m around the trunk and 4 m up it: ropes of fibre that part and meet again, and
// between them furrows deep enough for a hand. Two sets of long furrows cross each other at a narrow angle.
let drift = grain(uv, vec2f(4., 3.), 210.) * 1.5 + grain(uv, vec2f(9., 7.), 211.) * .55
  + grain(uv, vec2f(22., 18.), 212.) * .18;
let stray = grain(uv, vec2f(5., 4.), 213.) * 1.7 + grain(uv, vec2f(12., 9.), 214.) * .5;
let a = uv.x * 11. + drift; let b = uv.x * 11. + drift * .4 + stray + .3;
let c = uv.x * 37. + drift * 2.6 + stray * 1.4;
let first = 1. - abs(fract(a) * 2. - 1.); let second = 1. - abs(fract(b) * 2. - 1.);
let third = 1. - abs(fract(c) * 2. - 1.);
let shallow = ramp(.35, .7, grain(uv, vec2f(6., 5.), 215.));
let rope = ramp(.03, .62, first) * mix(1., ramp(.0, .5, second), .35 + .6 * shallow);
let split = ramp(.0, .5, third + .5 * grain(uv, vec2f(16., 12.), 216.) - .2);
let ridge = rope * (.74 + .26 * split);
let q = uv + vec2f(.012 * drift, 0.);
let fibre = grain(q, vec2f(170., 12.), 217.) * .45 + grain(q, vec2f(80., 7.), 218.) * .3
  + grain(q, vec2f(320., 26.), 219.) * .25;
let worn = fbm(uv, 5., 4, 221.);
var color = mix(vec3f(.052, .025, .015), vec3f(.225, .105, .058), ramp(.05, .75, ridge));
color = mix(color, vec3f(.33, .225, .16), ramp(.35, .75, worn + .5 * (fibre - .5)) * ramp(.55, 1., ridge) * .75);
color *= (.45 + 1.1 * fibre) * (.84 + .32 * grain(uv, vec2f(26., 5.), 222.));
return stuff(color, clamp(ridge * .78 + fibre * .22, 0., 1.), .93);
