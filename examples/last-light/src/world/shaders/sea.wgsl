// The sea is a flat disc around the eye that reaches past the horizon. All its waves are slopes in the picture, and
// those too small for a pixel become roughness, so the path of the sun stays as broad and bright as it should be.
const MARKS = 10; const WAVES = 11;
@group(1) @binding(0) var shore_map: texture_2d<f32>; // root of the distance from the shore
struct Reach { corner: vec2f, size: vec2f, most: f32 }
@group(1) @binding(1) var<uniform> reach: Reach;

struct Point { @builtin(position) at: vec4f, @location(0) p: vec3f, @location(1) now: vec4f, @location(2) was: vec4f }
const SPOKES = 72u;
@vertex fn vs(@builtin(vertex_index) i: u32) -> Point {
  let corner = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(0u, 1u), vec2u(1u, 0u),
    vec2u(1u, 1u))[i % 6u];
  let ring = i / 6u / SPOKES + corner.y; let turn = f32(i / 6u % SPOKES + corner.x) / f32(SPOKES) * 2. * PI;
  let radius = select(12. * exp(f32(ring) * .33), 0., ring == 0u);
  let p = vec3f(frame.eye.x + sin(turn) * radius, 0., frame.eye.z - cos(turn) * radius); let w = vec4f(p, 1.);
  return Point(frame.clip * w, p, frame.steady * w, frame.before * w);
}

// How coarse a picture of `size` metres is under a pixel, as a mip level.
fn coarse(px: vec2f, py: vec2f, size: f32) -> f32 {
  return 10. + .25 * log2(max(dot(px, px) * dot(py, py), 1e-12)) - log2(size);
}
fn marks(uv: vec2f, lod: f32) -> vec4f { return textureSampleLevel(materials, tiled, uv, MARKS, lod); }

@fragment fn fs(in: Point) -> Pixel {
  let ray = frame.eye.xyz - in.p; let far = length(ray); let eye = ray / far; let time = frame.eye.w;
  let wind = frame.wind.xy; let side = vec2f(-wind.y, wind.x);
  let q = vec2f(dot(in.p.xz, wind), dot(in.p.xz, side)); let px = dpdx(q); let py = dpdy(q);

  // ---- waves of three sizes, each turned a little, and two trains of swell
  let gust = marks((q - vec2f(time * 4., 0.)) / 610., max(0., coarse(px, py, 610.))); let sets = .55 + .9 * gust.b;
  var slope = vec2f(0.); var lost = 0.;
  let sizes = array<f32, 3>(370., 88., 21.); let speeds = array<f32, 3>(8.5, 4.3, 2.1);
  let turns = array<f32, 3>(.2, -.35, .5); let steep = array<f32, 3>(.17, .22, .2);
  for (var i = 0; i < 3; i++) {
    let c = cos(turns[i]); let s = sin(turns[i]); let r = vec2f(q.x * c + q.y * s, q.y * c - q.x * s) / sizes[i];
    let rx = vec2f(px.x * c + px.y * s, px.y * c - px.x * s) / sizes[i];
    let ry = vec2f(py.x * c + py.y * s, py.y * c - py.x * s) / sizes[i];
    let read = textureSampleGrad(reliefs, tiled, r - vec2f(time * speeds[i] / sizes[i], 0.), WAVES, rx, ry).rg;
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
  let at = (in.p.xz - reach.corner) / reach.size; let inside = all(at > vec2f(0.)) && all(at < vec2f(1.));
  let root = textureSampleLevel(shore_map, clamped, at, 0.).r;
  let out = select(reach.most, root * root * reach.most, inside);
  let lace = marks(q / 13. + slope * .12 + time * .006, max(0., coarse(px, py, 13.)));
  let broken = marks(q / 47. - vec2f(time * .02, 0.), max(0., coarse(px, py, 47.)));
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
  var color = soft + frame.sun_light.rgb * (gloss(n, eye, frame.sun.xyz, rough, .02) + body * .045) * (1. - cliff * .5);
  let white = vec3f(.62, .64, .63) * (ambient(vec3f(0., 1., 0.))
    + frame.sun_light.rgb * (.16 + max(0., dot(n, frame.sun.xyz))) / PI);
  color = mix(color, white, foam); soft = mix(soft, white * .4, foam);
  return pixel(Lit(color, soft), in.p, in.now, in.was, 1.);
}
