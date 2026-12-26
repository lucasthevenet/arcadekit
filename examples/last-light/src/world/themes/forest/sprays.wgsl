// Four pictures of green in one, each growing up from the lower edge of its quarter. The height doubles as the shape:
// it is 0 where nothing grows. The first two are boughs seen from above, the third a frond of fern, the last a whole
// crown from the side.
let quarter = floor(uv * 2.); let kind = quarter.x + 2. * quarter.y; let q = fract(uv * 2.);
let bow = (value(vec2f(q.y * .5, .1 + kind * .2), 4., 230.) - .5) * mix(.16, .04, step(2., kind)) * q.y;
let x = q.x - .5 - bow; let hand = step(0., x); let out = abs(x); let y = q.y;
let ground = vec3f(.42, .45, .40);
var top = 0.; var color = ground;
if (kind < 2.) {
  // Twigs leave the spine on both sides, and flat needles stand along each of them. The card is twice as long as wide.
  let count = select(22., 17., kind > 0.); let lean = select(.62, .9, kind > 0.); let p = vec2f(out, y * 2.);
  let place = (y * 2. - out * lean) * count * .5 - .5 * hand;
  for (var i = -2; i <= 2; i++) {
    let row = floor(place) + f32(i); let h = hash(vec2f(row * 2. + hand, 7. + kind), 231.);
    let start = (row + .5 * hand + .2 + .6 * h.x) * 2. / count; let from_root = start * .5;
    if (row < 0. || from_root > .97 || (kind > 0. && h.z > .86)) { continue; }
    let tilt = lean + (h.y - .5) * .35; let way = normalize(vec2f(1., tilt)); let off = p - vec2f(0., start);
    let long = (.46 * pow(max(1. - from_root, 0.), .55) * ramp(-.2, .16, from_root) + .04) * (.72 + .36 * h.z);
    let along = dot(off, way); let bent = along * along * (.35 - .9 * h.x) * .6;
    let across = dot(off, vec2f(-way.y, way.x)) + bent; let t = along / long;
    if (t < -.05 || t > 1.08) { continue; }
    let needle = mix(.088, .042, clamp(t, 0., 1.)) * (.85 + .4 * h.x);
    let reach = abs(across) / needle; let step_at = (along - abs(across) * .75) * 50. + .5 * step(0., across);
    let own = hash(vec2f(floor(step_at), row * 2. + hand), 232. + step(0., across)).x;
    let blade = abs(fract(step_at) - .5) * 2.;
    let green = step(reach, .72 + .28 * own) * step(blade, .86 - .5 * reach * reach) * step(along, long);
    let stem = step(abs(across), .0065 * (1.2 - t));
    let high = max(green * (.5 + .22 * h.y + .2 * (1. - blade) - .12 * reach), stem * .8);
    if (high > top) {
      top = high;
      color = mix(vec3f(.60, .64, .52), vec3f(1., 1., .82), clamp(t * .5 + .45 * h.y + .2 * own - .1, 0., 1.))
        * (.7 + .5 * (1. - blade));
      color = mix(color, vec3f(.62, .42, .26), stem * (1. - green * .5));
    }
  }
  let spine = step(abs(x), .0062 * (1.25 - y)) * step(y, .96);
  if (spine > 0. && top < .84) { top = .84; color = vec3f(.6, .42, .27); }
} else if (kind < 3.) {
  // A frond: narrow leaflets, almost square to the spine, that end in a point.
  let count = 34.; let place = (y - out * .16) * count - .5 * hand;
  for (var i = -1; i <= 1; i++) {
    let row = floor(place) + f32(i); let h = hash(vec2f(row * 2. + hand, 9.), 233.);
    let start = (row + .5 * hand + .5) / count; if (row < 1. || start > .985) { continue; }
    let long = .47 * pow(max(1. - start, 0.), .7) * ramp(-.1, .3, start) * (.86 + .2 * h.x) + .012; let t = out / long;
    if (t > 1.) { continue; }
    let away = (y - start - out * (.12 + .1 * h.y) + .05 * t * t * h.z) * count;
    let wide = .56 * sqrt(1. - t * t) * (1. - .35 * t) * (.9 + .1 * sin(out * 210.));
    if (abs(away) > wide) { continue; }
    let rib = 1. - ramp(0., .13, abs(away)); let high = .55 + .3 * (1. - abs(away) / wide) - .16 * rib;
    if (high > top) {
      top = high;
      color = mix(vec3f(.72, .76, .62), vec3f(1., 1., .8), .35 * h.x + .5 * t) * (.78 + .3 * step(0., away));
    }
  }
  if (abs(x) < .0055 * (1.3 - y) && y < .98) { top = .9; color = vec3f(.72, .62, .36); }
} else {
  // Rows of hanging boughs. The upper side of each is bright, and needles hang from it in a ragged fringe.
  let count = 27.;
  for (var i = -3; i <= 4; i++) {
    let row = floor(y * count) + f32(i); let h = hash(vec2f(row * 2. + hand, 11.), 234.);
    let start = (row + .3 + .7 * h.x) / count;
    if (start < .02 || start > .985) { continue; }
    let long = (.48 * pow(1. - start, .8) * (.7 + .3 * ramp(0., .2, start)) + .015) * (.5 + .52 * h.y);
    let t = out / long;
    if (t > 1.) { continue; }
    let middle = start + out * (.02 + .34 * start + .3 * (h.z - .5)) - out * out * (1.1 - .6 * start);
    let fringe = grain(vec2f(x * 1.5 + .5, y + h.z), vec2f(96., 30.), 235.) * .6
      + grain(vec2f(x + .5, y + h.z), vec2f(150., 90.), 236.) * .4;
    let body = (1.7 - 1.05 * t) * (.75 + .5 * h.x) / count; let away = (y - middle) / body;
    if (away > .22 + .3 * fringe || away < -.35 - 1.1 * fringe * sqrt(1.02 - t)) { continue; }
    if (fringe < .16 + .16 * t * t) { continue; }
    let high = .52 + .22 * (away + .8) + .16 * h.z;
    if (high > top) {
      top = high;
      color = mix(vec3f(.36, .41, .34), vec3f(1., 1., .82), clamp(.6 + .7 * away + .25 * t, 0., 1.));
      color *= .6 + .7 * fringe;
    }
  }
  if (out < .009 * (1.1 - y) && top < .5) { top = .5; color = vec3f(.4, .3, .22); }
}
let edge = max(abs(q.x - .5), abs(q.y - .5)); top *= step(edge, .494);
return stuff(color * color * .5, top, .7);
