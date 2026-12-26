// The sea is a flat disc around the camera that reaches past the horizon. All its waves are slopes in the picture, and
// those too small for a pixel become roughness, so the path of the sun stays as broad and bright as it should be.
// The root of the distance from the shore, blended between the points of the map.
fn shore_at(at: vec2f) -> f32 {
  let p = clamp(at * SHORE_SIZE - .5, vec2f(0.), SHORE_SIZE - 1.001); let f = fract(p); let first = u32(p.x) + u32(p.y) * u32(SHORE_SIZE.x);
  let below = first + u32(SHORE_SIZE.x);
  return mix(mix(tables.shore.read.root(first), tables.shore.read.root(first + 1u), f.x),
    mix(tables.shore.read.root(below), tables.shore.read.root(below + 1u), f.x), f.y);
}
// How coarse a picture of `size` metres is under a pixel, as a mip level.
fn coarse(px: vec2f, py: vec2f, size: f32) -> f32 {
  return 10. + .25 * log2(max(dot(px, px) * dot(py, py), 1e-12)) - log2(size);
}

fn sea(p: vec3f) -> vec3f {
  let ray = frame.eye - p; let far = length(ray); let eye = ray / far; let time = frame.clock;
  let wind = frame.wind.xy; let side = vec2f(-wind.y, wind.x);
  let q = vec2f(dot(p.xz, wind), dot(p.xz, side)); let px = dpdx(q); let py = dpdy(q);

  // ---- waves of three sizes, each turned a little, and two trains of swell
  let gust = marks((q - vec2f(time * 4., 0.)) / 610., px / 610., py / 610.); let sets = .55 + .9 * gust.b;
  var slope = vec2f(0.); var lost = 0.;
  let sizes = array<f32, 3>(370., 88., 21.); let speeds = array<f32, 3>(8.5, 4.3, 2.1);
  let turns = array<f32, 3>(.2, -.35, .5); let steep = array<f32, 3>(.17, .22, .2);
  for (var i = 0; i < 3; i++) {
    let c = cos(turns[i]); let s = sin(turns[i]); let r = vec2f(q.x * c + q.y * s, q.y * c - q.x * s) / sizes[i];
    let rx = vec2f(px.x * c + px.y * s, px.y * c - px.x * s) / sizes[i];
    let ry = vec2f(py.x * c + py.y * s, py.y * c - py.x * s) / sizes[i];
    let read = look(WAVES, r - vec2f(time * speeds[i] / sizes[i], 0.), rx, ry).relief.rg;
    let wave = (read * 2. - 1.) * steep[i] * sets;
    slope += vec2f(wave.x * c - wave.y * s, wave.y * c + wave.x * s);
    lost += steep[i] * steep[i] * sets * sets * .09 * clamp((coarse(px, py, sizes[i]) - 2.) / 5., 0., 1.);
  }
  for (var i = 0; i < 2; i++) {
    let k = array<vec2f, 2>(vec2f(.062, .021), vec2f(.092, -.045))[i];
    let still = ramp(1.2, .3, length(vec2f(dot(px, k), dot(py, k))));
    slope += k * cos(dot(q, k) - time * sqrt(9.8 * length(k)) + gust.a * 5.) * .62 * sets * still;
  }
  let n = normalize(vec3f(-(slope.x * wind.x + slope.y * side.x), 1., -(slope.x * wind.y + slope.y * side.y)));
  let spread = .0035 + lost; let rough = sqrt(sqrt(2. * spread)); let blunt = sqrt(spread);

  // ---- the shore: paler water, foam that comes in as lines and lies on the rocks as lace
  let at = (p.xz - SHORE_FROM) / (SHORE_SIZE * SHORE_STEP); let inside = all(at > vec2f(0.)) && all(at < vec2f(1.));
  let root = shore_at(at);
  let out = select(SHORE_MOST, root * root * SHORE_MOST, inside);
  let lace = marks(q / 13. + slope * .12 + time * .006, px / 13., py / 13.);
  let broken = marks(q / 47. - vec2f(time * .02, 0.), px / 47., py / 47.);
  let run = sin(out * .19 + time * .42 + (broken.b - .5) * 7.); let swash = 3.5 + 2.5 * sin(time * .35 + broken.a * 9.);
  let line = pow(max(run, 0.), 9.) * ramp(62., 8., out) * ramp(.46, .70, broken.a + ramp(30., 5., out) * .25);
  let caps = ramp(.80, .93, broken.g * .6 + gust.b * .45) * ramp(60., 150., out);
  let web = mix(1. - lace.r, .5, .25) + lace.g * .6;
  let foam = clamp(ramp(.55, .95, web * .5 + max(line, ramp(swash + 5., swash - 2., out)) * .75) + caps * lace.g * .8,
    0., 1.);

  // ---- light
  let nv = max(dot(n, eye), .6 * blunt + .004); let mirrored = .02 + .98 * pow(1. - nv, 5.);
  var way = reflect(-eye, n); way.y = abs(way.y) + blunt * .55; way = normalize(way);
  let cliff = ramp(70., 0., out) * .65;
  let sky = mix(reflected(way, clamp(rough * .8, .1, .6)), frame.ground.rgb * .45, cliff);
  let shallow = exp(-out / 26.); let body = mix(vec3f(.0045, .020, .026), vec3f(.035, .095, .085), shallow);
  let crest = max(0., dot(slope, wind)) * max(0., -dot(normalize(eye.xz), normalize(frame.sun.xz)));
  var soft = (body + vec3f(.01, .05, .04) * crest) * ambient(vec3f(0., 1., 0.)) * (1. - mirrored) * 1.4
    + sky * mirrored;
  var color = soft + frame.sun_light.rgb * (gloss(n, eye, frame.sun, rough, .02) + body * .045) * (1. - cliff * .5);
  let white = vec3f(.62, .64, .63) * (ambient(vec3f(0., 1., 0.))
    + frame.sun_light.rgb * (.16 + max(0., dot(n, frame.sun))) / PI);
  color = mix(color, white, foam); soft = mix(soft, white * .4, foam);
  return pixel(Lit(color, soft), p, THING);
}
